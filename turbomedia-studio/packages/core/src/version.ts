import type { FormatVersion, Project, Tracks } from './types';

/**
 * Version minimale du format capable de représenter ce projet : 2 dès qu'un calque porte une
 * déformation (`Layer.deform` : warp, squelette, animation de ceux-ci), qu'un groupe porte un squelette
 * (`Group.rig`, `Layer.bind`) ou qu'une image clé utilise une
 * courbe de Bézier (`ease: 'bezier'`, inconnue des versions antérieures), 1 sinon. Les projets qui n'utilisent pas les nouveautés restent
 * ainsi lisibles par les éditeurs et players antérieurs.
 */
export function requiredFormatVersion(project: Pick<Project, 'sequences'>): FormatVersion {
  const bezier = (tracks: Tracks) => Object.values(tracks).some((keys) => keys?.some((k) => k.ease === 'bezier'));
  return project.sequences.some((s) => s.layers.some((l) => l.deform || l.bind || bezier(l.tracks)) || s.groups.some((g) => g.rig || bezier(g.tracks))) ? 2 : 1;
}

/** Le projet, avec `version` alignée sur son contenu — à appeler avant toute écriture (sauvegarde, export). */
export function withFormatVersion(project: Project): Project {
  const version = requiredFormatVersion(project);
  return version === project.version ? project : { ...project, version };
}

/**
 * Tableaux de nombres d'un JSON indenté remis sur une seule ligne. `JSON.stringify(…, null, 2)` écrit
 * un nombre par ligne : un maillage dense (déplacements, poids des os) triplerait la taille du fichier.
 * Le reste du document garde son indentation (lisible, diffs propres). Sûr : dans un JSON, un retour à la
 * ligne ne peut apparaître que dans la mise en forme (il est échappé dans les chaînes).
 */
export function compactNumberArrays(json: string): string {
  return json.replace(/\[\n(?:[ \t]*-?\d[\d.eE+-]*,\n)*[ \t]*-?\d[\d.eE+-]*\n[ \t]*\]/g, (match) =>
    `[${match
      .slice(1, -1)
      .split(',')
      .map((n) => n.trim())
      .join(', ')}]`,
  );
}

/** Texte du fichier projet : version alignée sur le contenu, indenté, tableaux de nombres compacts. */
export function stringifyProject(project: Project): string {
  return `${compactNumberArrays(JSON.stringify(withFormatVersion(project), null, 2))}\n`;
}
