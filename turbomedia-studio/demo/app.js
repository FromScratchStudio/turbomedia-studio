import { TurboMediaPlayer } from './vendor/turbomedia-player.esm.js';

const els = {
  projectList: document.getElementById('project-list'),
  sequenceTabs: document.getElementById('sequence-tabs'),
  host: document.getElementById('player-host'),
  status: document.getElementById('status'),
  title: document.getElementById('project-title'),
  description: document.getElementById('project-description'),
};

/** Player courant (un seul à la fois) et métadonnées du projet affiché, pour les libellés de l'interface. */
let player = null;
let currentProjectData = null;
let currentProjectId = null;

const escapeHtml = (s) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

function setStatus(text) {
  els.status.textContent = text;
}

/** Catalogue : uniquement des métadonnées (titre, description, chemin). Le contenu de chaque projet
 *  n'est récupéré qu'au moment où l'utilisateur le choisit — aucun chargement anticipé inutile. */
async function loadCatalog() {
  setStatus('Chargement du catalogue…');
  const res = await fetch('catalog.json');
  if (!res.ok) throw new Error(`catalog.json : HTTP ${res.status}`);
  const catalog = await res.json();
  renderProjectList(catalog.projects);
  setStatus('Choisissez un projet dans la liste.');
}

function renderProjectList(projects) {
  els.projectList.innerHTML = '';
  for (const project of projects) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'project-item';
    button.dataset.projectId = project.id;
    button.innerHTML = `<strong>${escapeHtml(project.title)}</strong><span>${escapeHtml(project.description)}</span>`;
    button.addEventListener('click', () => selectProject(project));
    els.projectList.appendChild(button);
  }
}

function markActiveProject(id) {
  for (const button of els.projectList.querySelectorAll('.project-item')) {
    button.classList.toggle('active', button.dataset.projectId === id);
  }
}

function markActiveSequence(index) {
  for (const button of els.sequenceTabs.querySelectorAll('button')) {
    button.classList.toggle('active', Number(button.dataset.index) === index);
  }
}

function renderSequenceTabs(sequences) {
  els.sequenceTabs.innerHTML = '';
  sequences.forEach((sequence, index) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.dataset.index = String(index);
    button.textContent = sequence.name || `Séquence ${index + 1}`;
    button.addEventListener('click', () => player?.goToSequence(index));
    els.sequenceTabs.appendChild(button);
  });
  markActiveSequence(0);
}

/** Abonnement aux événements du player pour tenir la barre d'état et l'onglet actif à jour. */
function bindPlayerStatus() {
  const update = (state) => {
    markActiveSequence(state.sequenceIndex);
    const name = currentProjectData.sequences[state.sequenceIndex]?.name ?? `#${state.sequenceIndex + 1}`;
    setStatus(
      `Séquence « ${name} » (${state.sequenceIndex + 1}/${state.sequenceCount}) · étape ${state.step}/${state.stepCount} · ${state.playing ? 'lecture' : 'pause'}`,
    );
  };
  for (const event of ['play', 'pause', 'step', 'sequencechange', 'end']) player.on(event, update);
  update(player.state);
}

/**
 * Charge le projet choisi à la demande (un seul fetch, réutilisé à la fois pour les métadonnées des
 * onglets de séquence et pour la construction du player) puis remplace le player affiché.
 */
async function selectProject(project) {
  if (currentProjectId === project.id) return;
  currentProjectId = project.id;
  markActiveProject(project.id);
  els.sequenceTabs.innerHTML = '';
  els.title.textContent = project.title;
  els.description.textContent = project.description;
  setStatus(`Chargement de « ${project.title} »…`);

  try {
    const projectUrl = new URL(project.path, document.baseURI).href;
    const res = await fetch(projectUrl);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    currentProjectData = await res.json();

    player?.destroy();
    player = await TurboMediaPlayer.load(els.host, currentProjectData, {
      // Les chemins d'assets relatifs (ex. "assets/logo.svg") se résolvent depuis le dossier du
      // projet, pas depuis celui de cette page — indispensable puisque sequence.json n'est pas à la racine.
      baseUrl: projectUrl,
      mode: 'step',
      controls: true,
      startOverlay: true,
    });
    renderSequenceTabs(currentProjectData.sequences);
    bindPlayerStatus();
  } catch (error) {
    setStatus(`Erreur de chargement : ${error.message}`);
    currentProjectId = null;
  }
}

loadCatalog().catch((error) => setStatus(`Erreur : ${error.message}`));
