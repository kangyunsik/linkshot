import { RULES } from './world.js';

export const TEAM_IDS = Object.freeze(['blue', 'red']);
export const TEAM_COLORS = Object.freeze({ blue: '#79baff', red: '#ff817a' });
export const TEAM_NAMES = Object.freeze({ blue: '블루팀', red: '레드팀' });
export const TEAM_UNIFORMS = Object.freeze({
  blue: Object.freeze({ suit: '#285da8', armor: '#347ac6', dark: '#1b2a3b', visor: '#a5dcff' }),
  red: Object.freeze({ suit: '#a12e35', armor: '#c9474d', dark: '#3b2026', visor: '#ffd0ce' }),
});
export const sameTeam = (a, b) => TEAM_IDS.includes(a?.teamId) && a.teamId === b?.teamId;
export { normalizeGameType, isTeamGame } from './game-types.js';

const zones = new WeakMap();
export function teamSpawnZones(world) {
  if (zones.has(world)) return zones.get(world);
  if (world.spawns.some((point) => point.teamId)) { const result = { axis: 'x', blue: world.spawns.filter((point) => point.teamId === 'blue'), red: world.spawns.filter((point) => point.teamId === 'red') }; zones.set(world, result); return result; }
  const axis = world.width >= world.depth ? 'x' : 'z', extent = axis === 'x' ? world.width : world.depth;
  const sorted = [...world.spawns].sort((a, b) => a[axis] - b[axis]);
  const blue = sorted.filter((point) => point[axis] <= -extent * .2), red = sorted.filter((point) => point[axis] >= extent * .2);
  const minimum = Math.min(RULES.maxTeamPlayers, Math.floor(sorted.length / 2));
  const fallback = Math.max(1, Math.floor(sorted.length / 3));
  const result = { axis, blue: sorted.slice(0, Math.max(minimum, blue.length || fallback)), red: sorted.slice(-Math.max(minimum, red.length || fallback)) };
  zones.set(world, result); return result;
}

export function balancedTeam(players, human = true) {
  const roster = [...players];
  return [...TEAM_IDS].sort((a, b) => roster.filter((p) => p.teamId === a).length - roster.filter((p) => p.teamId === b).length || (human ? roster.filter((p) => p.teamId === a && !p.isBot).length - roster.filter((p) => p.teamId === b && !p.isBot).length : 0))[0];
}
