using System.Text.Json;
using System.Net;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Http.Features;
using Microsoft.Extensions.FileProviders;
using Photino.NET;

const string ClientHeader = "x-turbomedia-client";
const string ProjectFileName = "project.turbomedia.json";
const string AssetsDirectoryName = "assets";
const string RegistryDirectoryName = ".turbomedia-studio";
const string RegistryFileName = "projects.json";

var appVersion = typeof(Program).Assembly.GetName().Version?.ToString() ?? "0.1.0";
var editorRoot = ResolveEditorRoot();
var dataRoot = ResolveDataRoot(args);
var registry = new ProjectRegistry(Path.Combine(dataRoot, RegistryFileName));

var builder = WebApplication.CreateSlimBuilder(args);
builder.WebHost.UseKestrel(options => options.Listen(IPAddress.Loopback, 4317));
builder.Services.Configure<Microsoft.AspNetCore.Http.Json.JsonOptions>(options => options.SerializerOptions.PropertyNamingPolicy = JsonNamingPolicy.CamelCase);

var app = builder.Build();

app.UseExceptionHandler(errorApp =>
{
    errorApp.Run(async context =>
    {
        var exception = context.Features.Get<Microsoft.AspNetCore.Diagnostics.IExceptionHandlerFeature>()?.Error;
        var statusCode = exception is HttpException known ? known.StatusCode : StatusCodes.Status500InternalServerError;
        context.Response.StatusCode = statusCode;
        context.Response.ContentType = "application/json; charset=utf-8";
        await context.Response.WriteAsync(JsonSerializer.Serialize(new { error = exception?.Message ?? "Erreur inconnue" }));
    });
});

app.Use(async (context, next) =>
{
    AssertLocalHost(context.Request.Host.Host);
    await next();
});

app.MapGet("/api/health", () => Results.Json(new { ok = true, mode = "server", version = appVersion }));

app.MapGet("/api/fs/home", (HttpContext context) =>
{
    AssertTrustedClient(context.Request);
    return Results.Json(new { path = Environment.GetFolderPath(Environment.SpecialFolder.UserProfile) });
});

app.MapGet("/api/fs/list", async (HttpContext context, string? path) =>
{
    AssertTrustedClient(context.Request);
    var dir = RequireAbsoluteDirectory(path ?? Environment.GetFolderPath(Environment.SpecialFolder.UserProfile));
    return Results.Json(await ListFoldersAsync(dir));
});

app.MapPost("/api/fs/mkdir", async (HttpContext context) =>
{
    AssertTrustedClient(context.Request);
    var body = await ReadJsonAsync<Dictionary<string, JsonElement>>(context.Request) ?? [];
    var dir = RequireAbsoluteDirectory(body.TryGetValue("path", out var pathValue) ? pathValue.GetString() : null);
    Directory.CreateDirectory(dir);
    return Results.Json(await ListFoldersAsync(dir), statusCode: StatusCodes.Status201Created);
});

app.MapGet("/api/projects", async (HttpContext context) =>
{
    AssertTrustedClient(context.Request);
    return Results.Json(await registry.ListAsync());
});

app.MapPost("/api/projects", async (HttpContext context) =>
{
    AssertTrustedClient(context.Request);
    var body = await ReadJsonAsync<CreateProjectRequest>(context.Request)
        ?? throw new HttpException(StatusCodes.Status400BadRequest, "Corps de requête invalide");
    var rootPath = RequireAbsoluteDirectory(body.Path);
    if (!Directory.Exists(rootPath))
    {
        throw new HttpException(StatusCodes.Status404NotFound, $"Dossier introuvable : {rootPath}");
    }

    if (body.Document.ValueKind != JsonValueKind.Object)
    {
        throw new HttpException(StatusCodes.Status400BadRequest, "Document projet attendu");
    }

    var projectFilePath = Path.Combine(rootPath, ProjectFileName);
    if (File.Exists(projectFilePath))
    {
        throw new HttpException(StatusCodes.Status409Conflict, "Ce dossier contient déjà un projet : utilisez « Ouvrir un dossier existant »");
    }

    await File.WriteAllTextAsync(projectFilePath, JsonSerializer.Serialize(body.Document, ApiJsonOptions.Indented));
    Directory.CreateDirectory(Path.Combine(rootPath, AssetsDirectoryName));

    var title = body.Document.TryGetProperty("title", out var titleElement) && titleElement.ValueKind == JsonValueKind.String
        ? titleElement.GetString() ?? Path.GetFileName(rootPath)
        : Path.GetFileName(rootPath);

    var projectType = ResolveProjectType(body.Document);
    var entry = await registry.AddOrUpdateByLocationAsync(rootPath, title, projectType);
    return Results.Json(entry, statusCode: StatusCodes.Status201Created);
});

app.MapPost("/api/projects/import", async (HttpContext context) =>
{
    AssertTrustedClient(context.Request);
    var body = await ReadJsonAsync<Dictionary<string, JsonElement>>(context.Request)
        ?? throw new HttpException(StatusCodes.Status400BadRequest, "Corps de requête invalide");
    var rootPath = RequireAbsoluteDirectory(body.TryGetValue("path", out var pathValue) ? pathValue.GetString() : null);
    var info = await ReadProjectInfoAsync(rootPath);
    var entry = await registry.AddOrUpdateByLocationAsync(rootPath, info.Title, info.ProjectType);
    return Results.Json(entry);
});

app.MapDelete("/api/projects/{id}", async (HttpContext context, string id) =>
{
    AssertTrustedClient(context.Request);
    var removed = await registry.RemoveAsync(id);
    return removed ? Results.NoContent() : Results.NotFound(new { error = "Projet inconnu" });
});

app.MapGet("/api/projects/{id}/file-list", async (HttpContext context, string id) =>
{
    AssertTrustedClient(context.Request);
    var reference = await GetProjectAsync(registry, id);
    return Results.Json(ListFilesRecursive(reference.Location));
});

app.MapMethods("/api/projects/{id}/files/{**relativePath}", ["GET", "HEAD"], async (HttpContext context, string id, string relativePath) =>
{
    var reference = await GetProjectAsync(registry, id);
    var file = ResolveInside(reference.Location, DecodePath(relativePath));
    if (!File.Exists(file))
    {
        return Results.NotFound(new { error = "Fichier introuvable" });
    }

    var fileName = Path.GetFileName(file);
    var contentType = MimeType(fileName);
    var rangeFeature = context.Features.Get<IHttpResponseBodyFeature>();
    if (context.Request.Method == HttpMethods.Head)
    {
        context.Response.StatusCode = StatusCodes.Status200OK;
        context.Response.ContentType = contentType;
        context.Response.ContentLength = new FileInfo(file).Length;
        context.Response.Headers.CacheControl = "no-cache";
        context.Response.Headers.Append("Accept-Ranges", "bytes");
        return Results.Empty;
    }

    if (rangeFeature is not null)
    {
        context.Response.Headers.CacheControl = "no-cache";
        return Results.File(file, contentType, enableRangeProcessing: true);
    }

    context.Response.Headers.CacheControl = "no-cache";
    return Results.File(file, contentType);
});

app.MapPut("/api/projects/{id}/files/{**relativePath}", async (HttpContext context, string id, string relativePath) =>
{
    AssertTrustedClient(context.Request);
    var reference = await GetProjectAsync(registry, id);
    var relative = DecodePath(relativePath);
    var destination = ResolveInside(reference.Location, relative);
    await WriteStreamAtomicallyAsync(context.Request.Body, destination);

    if (string.Equals(relative, ProjectFileName, StringComparison.Ordinal))
    {
        ProjectInfo metadata;
        try
        {
            metadata = await ReadProjectInfoAsync(reference.Location);
        }
        catch (HttpException)
        {
            metadata = new ProjectInfo(reference.Title, reference.ProjectType);
        }

        await registry.UpdateAsync(reference.Id, metadata.Title, metadata.ProjectType, DateTimeOffset.UtcNow);
    }

    return Results.NoContent();
});

app.MapDelete("/api/projects/{id}/files/{**relativePath}", async (HttpContext context, string id, string relativePath) =>
{
    AssertTrustedClient(context.Request);
    var reference = await GetProjectAsync(registry, id);
    var relative = DecodePath(relativePath);
    if (string.Equals(relative, ProjectFileName, StringComparison.Ordinal))
    {
        throw new HttpException(StatusCodes.Status400BadRequest, "Le fichier projet ne peut pas être supprimé ainsi");
    }

    var destination = ResolveInside(reference.Location, relative);
    if (File.Exists(destination))
    {
        File.Delete(destination);
    }

    return Results.NoContent();
});

if (Directory.Exists(editorRoot))
{
    app.UseDefaultFiles(new DefaultFilesOptions
    {
        FileProvider = new PhysicalFileProvider(editorRoot),
        RequestPath = string.Empty,
    });

    app.UseStaticFiles(new StaticFileOptions
    {
        FileProvider = new PhysicalFileProvider(editorRoot),
        OnPrepareResponse = context =>
        {
            var path = context.Context.Request.Path.Value ?? string.Empty;
            context.Context.Response.Headers.CacheControl = path.StartsWith("/assets/", StringComparison.Ordinal)
                ? "public, max-age=31536000, immutable"
                : "no-cache";
        },
    });

    app.MapFallback(async context =>
    {
        if (context.Request.Path.StartsWithSegments("/api"))
        {
            context.Response.StatusCode = StatusCodes.Status404NotFound;
            context.Response.ContentType = "application/json; charset=utf-8";
            await context.Response.WriteAsync(JsonSerializer.Serialize(new { error = "Route inconnue" }));
            return;
        }

        var indexPath = Path.Combine(editorRoot, "index.html");
        context.Response.Headers.CacheControl = "no-cache";
        await context.Response.SendFileAsync(indexPath);
    });
}
else
{
    app.MapFallback((HttpContext context) =>
    {
        if (context.Request.Path.StartsWithSegments("/api"))
        {
            return Results.NotFound(new { error = "Route inconnue" });
        }

        return Results.Problem($"L'éditeur web est introuvable ({editorRoot}). Lancez tools/sync-editor-assets.sh après npm run build.");
    });
}

await app.StartAsync();
var url = "http://127.0.0.1:4317";
if (args.Contains("--server-only", StringComparer.Ordinal))
{
    Console.WriteLine($"TurboMédia Studio {appVersion} — serveur local en écoute sur {url}");
    await app.WaitForShutdownAsync();
    return;
}

var window = CreateWindow(url, appVersion);
window.WaitForClose();
await app.StopAsync();

static PhotinoWindow CreateWindow(string url, string appVersion)
{
    var window = new PhotinoWindow()
        .SetTitle($"TurboMédia Studio Desktop (.NET) — {appVersion}")
        .SetSize(1400, 900)
        .Center();

    window.Load(url);
    return window;
}

static string ResolveEditorRoot()
{
    var candidate = Environment.GetEnvironmentVariable("TURBOMEDIA_EDITOR_DIST");
    if (!string.IsNullOrWhiteSpace(candidate) && Directory.Exists(candidate))
    {
        return Path.GetFullPath(candidate);
    }

    var appBase = AppContext.BaseDirectory;
    var packaged = Path.Combine(appBase, "wwwroot", "editor");
    if (File.Exists(Path.Combine(packaged, "index.html")))
    {
        return packaged;
    }

    var repoFallback = Path.GetFullPath(Path.Combine(appBase, "..", "..", "..", "..", "apps", "editor", "dist"));
    return repoFallback;
}

static async Task<T?> ReadJsonAsync<T>(HttpRequest request)
{
    const int maxJsonBody = 10 * 1024 * 1024;
    if (request.ContentLength > maxJsonBody)
    {
        throw new HttpException(StatusCodes.Status413PayloadTooLarge, "Corps de requête trop volumineux");
    }

    await using var buffer = new MemoryStream();
    var chunk = new byte[81_920];
    var total = 0;
    int read;
    while ((read = await request.Body.ReadAsync(chunk)) > 0)
    {
        total += read;
        if (total > maxJsonBody)
        {
            throw new HttpException(StatusCodes.Status413PayloadTooLarge, "Corps de requête trop volumineux");
        }

        await buffer.WriteAsync(chunk.AsMemory(0, read));
    }

    buffer.Position = 0;
    try
    {
        return await JsonSerializer.DeserializeAsync<T>(buffer, ApiJsonOptions.Default);
    }
    catch (JsonException)
    {
        throw new HttpException(StatusCodes.Status400BadRequest, "JSON invalide");
    }
}

static string ResolveDataRoot(string[] args)
{
    var explicitValue = args.FirstOrDefault(arg => arg.StartsWith("--data=", StringComparison.OrdinalIgnoreCase));
    if (!string.IsNullOrWhiteSpace(explicitValue))
    {
        var raw = explicitValue.Split('=', 2)[1];
        return Path.GetFullPath(raw);
    }

    var fromEnv = Environment.GetEnvironmentVariable("TURBOMEDIA_HOME");
    if (!string.IsNullOrWhiteSpace(fromEnv))
    {
        return Path.GetFullPath(fromEnv);
    }

    var home = Environment.GetFolderPath(Environment.SpecialFolder.UserProfile);
    return Path.Combine(home, RegistryDirectoryName);
}

static void AssertLocalHost(string host)
{
    if (string.IsNullOrWhiteSpace(host))
    {
        throw new HttpException(StatusCodes.Status403Forbidden, "Hôte non autorisé");
    }

    var normalized = host.Split(':')[0];
    if (normalized is "127.0.0.1" or "localhost" or "[::1]" or "::1")
    {
        return;
    }

    throw new HttpException(StatusCodes.Status403Forbidden, "Hôte non autorisé");
}

static void AssertTrustedClient(HttpRequest request)
{
    if (!request.Headers.TryGetValue(ClientHeader, out var value) || value != "1")
    {
        throw new HttpException(StatusCodes.Status403Forbidden, "Client non autorisé");
    }

    var origin = request.Headers.Origin.ToString();
    if (string.IsNullOrWhiteSpace(origin))
    {
        return;
    }

    if (!Uri.TryCreate(origin, UriKind.Absolute, out var uri))
    {
        throw new HttpException(StatusCodes.Status403Forbidden, "Origine non autorisée");
    }

    if (!string.Equals(uri.Authority, request.Host.Value, StringComparison.OrdinalIgnoreCase))
    {
        throw new HttpException(StatusCodes.Status403Forbidden, "Origine non autorisée");
    }
}

static string RequireAbsoluteDirectory(string? value)
{
    if (string.IsNullOrWhiteSpace(value))
    {
        throw new HttpException(StatusCodes.Status400BadRequest, "Chemin de dossier attendu");
    }

    if (value.Contains('\0'))
    {
        throw new HttpException(StatusCodes.Status400BadRequest, "Chemin de dossier attendu");
    }

    if (!Path.IsPathRooted(value))
    {
        throw new HttpException(StatusCodes.Status400BadRequest, "Chemin absolu attendu");
    }

    return Path.GetFullPath(value);
}

static string ResolveInside(string root, string relativePath)
{
    if (relativePath.Contains('\0') || relativePath.StartsWith('/', StringComparison.Ordinal))
    {
        throw new HttpException(StatusCodes.Status400BadRequest, "Chemin invalide");
    }

    var segments = relativePath
        .Split('/', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries)
        .Where(segment => segment != ".")
        .ToArray();

    if (segments.Length == 0)
    {
        throw new HttpException(StatusCodes.Status400BadRequest, "Chemin vide");
    }

    foreach (var segment in segments)
    {
        if (segment == ".." || segment.Contains('\\') || Path.IsPathRooted(segment) || segment.Contains(':'))
        {
            throw new HttpException(StatusCodes.Status400BadRequest, "Chemin hors du projet refusé");
        }
    }

    var basePath = Path.GetFullPath(root);
    var combined = segments.Aggregate(basePath, Path.Combine);
    var fullPath = Path.GetFullPath(combined);
    if (!fullPath.StartsWith(basePath, StringComparison.Ordinal))
    {
        throw new HttpException(StatusCodes.Status400BadRequest, "Chemin hors du projet refusé");
    }

    return fullPath;
}

static string DecodePath(string encoded)
{
    try
    {
        return string.Join('/', encoded.Split('/').Select(Uri.UnescapeDataString));
    }
    catch
    {
        throw new HttpException(StatusCodes.Status400BadRequest, "Chemin mal encodé");
    }
}

static async Task WriteStreamAtomicallyAsync(Stream source, string destination)
{
    Directory.CreateDirectory(Path.GetDirectoryName(destination)!);
    var tempFile = $"{destination}.{Guid.NewGuid():N}.tmp";
    try
    {
        await using (var output = File.Create(tempFile))
        {
            await source.CopyToAsync(output);
        }

        File.Move(tempFile, destination, overwrite: true);
    }
    catch
    {
        if (File.Exists(tempFile))
        {
            File.Delete(tempFile);
        }

        throw;
    }
}

static IReadOnlyList<string> ListFilesRecursive(string root)
{
    var result = new List<string>();
    foreach (var file in Directory.EnumerateFiles(root, "*", SearchOption.AllDirectories))
    {
        var relative = Path.GetRelativePath(root, file).Replace('\\', '/');
        result.Add(relative);
    }

    result.Sort(StringComparer.Ordinal);
    return result;
}

static async Task<FolderListing> ListFoldersAsync(string root)
{
    if (!Directory.Exists(root))
    {
        throw new HttpException(StatusCodes.Status404NotFound, $"Dossier introuvable : {root}");
    }

    var directories = Directory.EnumerateDirectories(root)
        .Select(path => new FolderItem(Path.GetFileName(path), path))
        .Where(item => !item.Name.StartsWith('.', StringComparison.Ordinal))
        .OrderBy(item => item.Name, StringComparer.CurrentCultureIgnoreCase)
        .ToArray();

    var isProject = File.Exists(Path.Combine(root, ProjectFileName));
    var parent = Directory.GetParent(root)?.FullName;
    return await Task.FromResult(new FolderListing(root, parent == root ? null : parent, isProject, directories));
}

static async Task<ProjectReference> GetProjectAsync(ProjectRegistry registry, string id)
{
    var project = await registry.GetAsync(id);
    return project ?? throw new HttpException(StatusCodes.Status404NotFound, "Projet inconnu");
}

static async Task<ProjectInfo> ReadProjectInfoAsync(string rootPath)
{
    var filePath = Path.Combine(rootPath, ProjectFileName);
    if (!File.Exists(filePath))
    {
        throw new HttpException(StatusCodes.Status404NotFound, $"Aucun fichier {ProjectFileName} dans ce dossier");
    }

    JsonDocument document;
    try
    {
        await using var stream = File.OpenRead(filePath);
        document = await JsonDocument.ParseAsync(stream);
    }
    catch (JsonException)
    {
        throw new HttpException(StatusCodes.Status422UnprocessableEntity, $"{ProjectFileName} n'est pas un JSON valide");
    }

    using (document)
    {
        var root = document.RootElement;
        if (root.ValueKind != JsonValueKind.Object)
        {
            return new ProjectInfo(Path.GetFileName(rootPath), "turbomedia");
        }

        var title = root.TryGetProperty("title", out var titleElement) && titleElement.ValueKind == JsonValueKind.String
            ? titleElement.GetString() ?? Path.GetFileName(rootPath)
            : Path.GetFileName(rootPath);
        var projectType = ResolveProjectType(root);
        return new ProjectInfo(title, projectType);
    }
}

static string ResolveProjectType(JsonElement document)
{
    if (document.TryGetProperty("projectType", out var typeElement) &&
        typeElement.ValueKind == JsonValueKind.String &&
        string.Equals(typeElement.GetString(), "storyboard", StringComparison.Ordinal))
    {
        return "storyboard";
    }

    return "turbomedia";
}

static string MimeType(string fileName)
{
    var ext = Path.GetExtension(fileName).TrimStart('.').ToLowerInvariant();
    return ext switch
    {
        "html" or "htm" => "text/html; charset=utf-8",
        "js" or "mjs" => "text/javascript; charset=utf-8",
        "css" => "text/css; charset=utf-8",
        "json" => "application/json; charset=utf-8",
        "svg" => "image/svg+xml",
        "png" => "image/png",
        "jpg" or "jpeg" => "image/jpeg",
        "gif" => "image/gif",
        "webp" => "image/webp",
        "avif" => "image/avif",
        "bmp" => "image/bmp",
        "ico" => "image/x-icon",
        "mp4" or "m4v" => "video/mp4",
        "webm" => "video/webm",
        "ogv" => "video/ogg",
        "mov" => "video/quicktime",
        "mp3" => "audio/mpeg",
        "wav" => "audio/wav",
        "ogg" or "oga" or "opus" => "audio/ogg",
        "m4a" => "audio/mp4",
        "aac" => "audio/aac",
        "flac" => "audio/flac",
        "woff" => "font/woff",
        "woff2" => "font/woff2",
        "txt" => "text/plain; charset=utf-8",
        _ => "application/octet-stream",
    };
}

internal sealed class HttpException(int statusCode, string message) : Exception(message)
{
    public int StatusCode { get; } = statusCode;
}

internal sealed record FolderItem(string Name, string Path);
internal sealed record FolderListing(string Path, string? Parent, bool IsProject, IReadOnlyList<FolderItem> Folders);
internal sealed record ProjectInfo(string Title, string ProjectType);
internal sealed record CreateProjectRequest(string Path, JsonElement Document);

internal static class ApiJsonOptions
{
    public static readonly JsonSerializerOptions Default = new(JsonSerializerDefaults.Web);
    public static readonly JsonSerializerOptions Indented = new(JsonSerializerDefaults.Web) { WriteIndented = true };
}

internal sealed class ProjectRegistry(string filePath)
{
    private readonly SemaphoreSlim _mutex = new(1, 1);

    public async Task<IReadOnlyList<ProjectReference>> ListAsync()
    {
        var refs = await ReadAsync();
        return refs.OrderByDescending(item => item.UpdatedAt).ToArray();
    }

    public async Task<ProjectReference?> GetAsync(string id)
    {
        var refs = await ReadAsync();
        return refs.FirstOrDefault(project => project.Id == id);
    }

    public async Task<ProjectReference> AddOrUpdateByLocationAsync(string location, string title, string projectType)
    {
        await _mutex.WaitAsync();
        try
        {
            var refs = await ReadAsync();
            var now = DateTimeOffset.UtcNow;
            var existing = refs.FirstOrDefault(project => string.Equals(project.Location, location, StringComparison.Ordinal));
            if (existing is not null)
            {
                existing.Title = title;
                existing.ProjectType = projectType;
                existing.UpdatedAt = now;
                await WriteAsync(refs);
                return existing;
            }

            var created = new ProjectReference
            {
                Id = Guid.NewGuid().ToString("N"),
                Title = title,
                ProjectType = projectType,
                Location = location,
                UpdatedAt = now,
            };
            refs.Add(created);
            await WriteAsync(refs);
            return created;
        }
        finally
        {
            _mutex.Release();
        }
    }

    public async Task UpdateAsync(string id, string title, string projectType, DateTimeOffset updatedAt)
    {
        await _mutex.WaitAsync();
        try
        {
            var refs = await ReadAsync();
            var project = refs.FirstOrDefault(item => item.Id == id);
            if (project is null)
            {
                return;
            }

            project.Title = title;
            project.ProjectType = projectType;
            project.UpdatedAt = updatedAt;
            await WriteAsync(refs);
        }
        finally
        {
            _mutex.Release();
        }
    }

    public async Task<bool> RemoveAsync(string id)
    {
        await _mutex.WaitAsync();
        try
        {
            var refs = await ReadAsync();
            var removed = refs.RemoveAll(item => item.Id == id) > 0;
            if (removed)
            {
                await WriteAsync(refs);
            }

            return removed;
        }
        finally
        {
            _mutex.Release();
        }
    }

    private async Task<List<ProjectReference>> ReadAsync()
    {
        if (!File.Exists(filePath))
        {
            return [];
        }

        await using var stream = File.OpenRead(filePath);
        var payload = await JsonSerializer.DeserializeAsync<ProjectRegistryPayload>(stream, ApiJsonOptions.Default);
        return payload?.Projects ?? [];
    }

    private async Task WriteAsync(List<ProjectReference> refs)
    {
        Directory.CreateDirectory(Path.GetDirectoryName(filePath)!);
        var tempFile = $"{filePath}.tmp";
        await using (var stream = File.Create(tempFile))
        {
            await JsonSerializer.SerializeAsync(stream, new ProjectRegistryPayload(refs), ApiJsonOptions.Indented);
        }

        File.Move(tempFile, filePath, overwrite: true);
    }
}

internal sealed record ProjectRegistryPayload(List<ProjectReference> Projects);

internal sealed class ProjectReference
{
    public string Id { get; set; } = string.Empty;
    public string Title { get; set; } = string.Empty;
    public string ProjectType { get; set; } = "turbomedia";
    public string Location { get; set; } = string.Empty;
    public DateTimeOffset UpdatedAt { get; set; } = DateTimeOffset.UtcNow;
}
