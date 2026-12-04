import { describe, expect, it } from 'vitest';
import { createProject, parseProject, removeAsset, setProjectSplash, type Asset, type Project } from '../src';

const logo: Asset = { id: 'logo', type: 'image', name: 'Mon logo', src: 'assets/logo.png' };
const base = (): Project => ({ ...createProject({ title: 'Splash' }), assets: [logo] });
const roundTrip = (project: Project) => parseProject(JSON.parse(JSON.stringify(project)));

describe('Écran de chargement personnalisé (Project.splash)', () => {
  it('par défaut : aucune personnalisation (champ absent)', () => {
    expect('splash' in roundTrip(base())).toBe(false);
  });

  it('logo, teinte et phrase font l’aller-retour JSON', () => {
    const project = setProjectSplash(base(), { logoAssetId: 'logo', logoTint: true, message: 'Patience.' });
    expect(roundTrip(project).splash).toEqual({ logoAssetId: 'logo', logoTint: true, message: 'Patience.' });
  });

  it('phrase vide = « aucune phrase » : conservée', () => {
    expect(roundTrip(setProjectSplash(base(), { message: '' })).splash).toEqual({ message: '' });
  });

  it('un logo qui n’existe plus est ignoré à la lecture (le reste est gardé)', () => {
    const raw = JSON.parse(JSON.stringify(setProjectSplash(base(), { logoAssetId: 'logo', message: 'Salut' })));
    raw.assets = [];
    expect(parseProject(raw).splash).toEqual({ message: 'Salut' });
    raw.splash = { logoAssetId: 'logo' };
    expect('splash' in parseProject(raw)).toBe(false);
  });

  it('setProjectSplash : une configuration vide disparaît ; la teinte n’existe qu’avec un logo', () => {
    const custom = setProjectSplash(base(), { message: 'x' });
    expect('splash' in setProjectSplash(custom, undefined)).toBe(false);
    expect('splash' in setProjectSplash(custom, {})).toBe(false);
    expect(setProjectSplash(base(), { logoTint: true, message: 'x' }).splash).toEqual({ message: 'x' });
    expect(setProjectSplash(base(), { logoAssetId: 'logo' }).splash).toEqual({ logoAssetId: 'logo' });
  });

  it('supprimer l’asset du logo rétablit le logo par défaut, sans perdre la phrase', () => {
    const project = setProjectSplash(base(), { logoAssetId: 'logo', logoTint: true, message: 'Patience.' });
    expect(removeAsset(project, 'logo').splash).toEqual({ message: 'Patience.' });
    expect('splash' in removeAsset(setProjectSplash(base(), { logoAssetId: 'logo' }), 'logo')).toBe(false);
  });
});
