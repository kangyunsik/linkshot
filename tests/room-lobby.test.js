import test from 'node:test';
import assert from 'node:assert/strict';
import { LobbyRoom, roomLobbyAction } from '../server/room-lobby.js';
import { RoomDirectory } from '../server/room-directory.js';
import { getWeapon } from '../shared/catalog.js';
import { getMap } from '../shared/world.js';

function fixture(options = {}) {
  let now = 1000; const room = new LobbyRoom('LOBBY', { bots: 0, gameType: 'teams', clock: () => now, ...options });
  const host = room.addPlayer('host', 'HOST'), guest = room.addPlayer('guest', 'GUEST');
  if (room.gameType === 'teams') room.team(guest.id, guest.id, guest.teamId);
  return { room, host, guest, advance(ms) { now += ms; room.tick(1 / 60); } };
}
test('staged rooms wait without combat, let users compose asymmetric teams and start only after human readiness', () => {
  const { room, host, guest, advance } = fixture(); const start = room.startedAt;
  assert.equal(room.phase, 'lobby'); advance(600_000); assert.equal(room.phase, 'lobby'); assert.equal(host.hp, 0); assert.equal(host.respawnAt, Infinity); assert.equal(room.startedAt, start);
  room.team(guest.id, null, 'blue'); assert.equal(guest.teamId, 'blue'); assert.throws(() => room.start(host.id), /준비/);
  roomLobbyAction(room, guest.id, { type: 'room-ready', ready: true }); assert.throws(() => room.start(host.id), /양 팀/);
  room.bot(host.id, { teamId: 'red', difficulty: 'advanced' }); const bot = [...room.players.values()].find((p) => p.isBot); assert.equal(bot.botDifficulty, 'advanced'); assert.equal(bot.teamId, 'red');
  room.start(host.id); assert.equal(room.phase, 'active'); assert.ok([...room.players.values()].every((p) => p.roomStatus === 'playing' && p.hp === 100)); assert.ok(host.x < bot.x);
  assert.throws(() => room.team(host.id, null, 'red'), /교전 중/); assert.throws(() => room.bot(host.id, { teamId: 'red' }), /경기 시작 전/);
});

test('a team-room guest must explicitly confirm a team before readiness or late entry; host reassignment requires confirmation again', () => {
  const room = new LobbyRoom('TEAMS', { bots: 0, gameType: 'teams' }), host = room.addPlayer('host','HOST'), guest = room.addPlayer('guest','GUEST');
  assert.equal(guest.teamConfirmed, false); assert.throws(() => roomLobbyAction(room,guest.id,{ type: 'room-ready', ready: true }), /팀을 먼저/); assert.throws(() => room.start(host.id), /팀을 먼저/);
  room.team(guest.id,guest.id,'red'); assert.equal(guest.teamConfirmed,true); room.team(host.id,guest.id,'blue'); assert.equal(guest.teamConfirmed,false);
  room.team(guest.id,guest.id,'red'); guest.ready = true; room.start(host.id); const late = room.addPlayer('late','LATE'); assert.throws(() => room.enter(late.id), /팀을 먼저/); room.team(late.id,late.id,'red'); room.enter(late.id); assert.equal(late.roomStatus,'playing');
});
test('late members cannot move, shoot, respawn or claim completion before explicitly entering; existing players are not reset', () => {
  const { room, host, guest, advance } = fixture({ fragLimit: 1 }); guest.ready = true; room.start(host.id); const deadline = room.endsAt, life = host.spawnCount; host.ammo = 7; host.hp = 63;
  const late = room.addPlayer('late', 'LATE'); const waitingLife = late.spawnCount; room.setInput(late.id, { fire: true, forward: 1 }); advance(5000);
  assert.equal(late.hp, 0); assert.equal(late.spawnCount, waitingLife); assert.equal(host.spawnCount, life); assert.equal(host.ammo, 7); assert.equal(host.hp, 63); assert.equal(room.endsAt, deadline);
  room.applyDamage(host, guest, 100, false, {}, getWeapon('rifle'), 6000); assert.equal(room.phase, 'ended'); assert.equal(room.result.rewards.late, undefined); assert.ok([...room.players.values()].every((p) => p.roomStatus === 'waiting')); assert.equal(room.result.rewards.host.points, 170);
});
test('lobby actions enforce ownership, loadout entitlement, capacity and wait-only team changes and preserve host migration', () => {
  const { room, host, guest } = fixture(); assert.throws(() => room.bot(guest.id, { teamId: 'red' }), /방장/); assert.throws(() => room.team(guest.id, host.id, 'red'), /자신|방장/);
  assert.throws(() => room.loadout(guest.id, { weaponId: 'm82' }), /보유/); room.loadout(guest.id, { weaponId: 'sniper' }); assert.equal(guest.nextWeaponId, 'sniper');
  for (let i = 0; i < 7; i++) room.bot(host.id, { teamId: 'red' });
  assert.throws(() => room.team(host.id, null, 'red'), /최대 8명/);
  assert.throws(() => room.bot(host.id, { teamId: 'red' }), /최대 8명/);
  room.team(guest.id, null, 'red'); assert.equal(guest.teamConfirmed, true);
  for (let i = 0; i < 7; i++) room.bot(host.id, { teamId: 'blue' });
  assert.deepEqual(room.summary().teams, { blue: 8, red: 8 });
  room.removePlayer(host.id); assert.equal(room.hostId, guest.id); room.bot(guest.id, { id: [...room.players.values()].find((p) => p.isBot).id, remove: true }); assert.equal(room.players.size, 14);
});
test('returning to a live room removes the combat body without resetting the round or giving waiting users death-only respawns', () => {
  const { room, host, guest, advance } = fixture(); guest.ready = true; room.start(host.id); const round = room.roundId, deadline = room.endsAt;
  room.returnToLobby(guest.id); const life = guest.spawnCount; assert.equal(guest.deaths, 1); room.selectLoadout(guest.id, { weaponId: 'sniper' }); advance(10_000); assert.equal(guest.hp, 0); assert.equal(guest.spawnCount, life);
  room.team(guest.id, null, 'blue'); room.enter(guest.id); assert.equal(guest.hp, 100); assert.equal(guest.spawnCount, life + 1); assert.equal(room.roundId, round); assert.equal(room.endsAt, deadline); assert.equal(host.roomStatus, 'playing');
});
test('staging is opt-in for LAN/custom rooms and never changes legacy solo/LAN/rated simulation contracts', async () => {
  const directory = new RoomDirectory({ mode: 'custom' }), staged = await directory.create({ bots: 0, staging: true }); staged.addPlayer('host', 'HOST');
  assert.equal(staged.phase, 'lobby'); assert.equal(directory.list()[0].staging, true); assert.equal(staged.snapshot().room.staging, true);
  const legacy = await directory.create({ bots: 0 }); assert.equal(legacy.phase, 'active'); assert.equal(roomLobbyAction(legacy, 'host', { type: 'input' }), false); assert.throws(() => roomLobbyAction(legacy, 'host', { type: 'room-start' }), /대기실/);
});

test('hosts edit each existing AI difficulty independently, including at full capacity, without adding another AI', () => {
  const { room, host, guest } = fixture();
  for (const teamId of ['red', 'blue']) for (let i = 0; i < 7; i++) room.bot(host.id, { teamId });
  const bots = [...room.players.values()].filter((p) => p.isBot), before = room.players.size;
  roomLobbyAction(room, host.id, { type: 'room-bot', id: bots[0].id, difficulty: 'advanced' });
  roomLobbyAction(room, host.id, { type: 'room-bot', id: bots[1].id, difficulty: 'intermediate' });
  assert.equal(room.players.size, before); assert.equal(bots[0].botDifficulty, 'advanced'); assert.equal(bots[1].botDifficulty, 'intermediate'); assert.equal(bots[2].botDifficulty, 'beginner');
  assert.throws(() => room.bot(guest.id, { id: bots[0].id, difficulty: 'beginner' }), /방장/);
  assert.throws(() => room.bot(host.id, { id: guest.id, difficulty: 'advanced' }), /AI/);
  assert.throws(() => room.bot(host.id, { id: bots[0].id, difficulty: '__proto__' }), /난이도/);
  assert.equal(bots[0].botDifficulty, 'advanced'); assert.equal(room.snapshot().players.find((p) => p.id === bots[1].id).botDifficulty, 'intermediate');
  guest.ready = true; room.start(host.id); assert.equal(bots[0].botDifficulty, 'advanced'); assert.throws(() => room.bot(host.id, { id: bots[0].id, difficulty: 'beginner' }), /경기 시작 전/);
});

test('the host can select a compatible map before and after a round, invalidating readiness for the old map', () => {
  const { room, host, guest } = fixture({ mapId: 'foundry' });
  const select = (id, mapId) => roomLobbyAction(room, id, { type: 'room-map', mapId });
  const ready = (mapId) => roomLobbyAction(room, guest.id, { type: 'room-ready', mapId, ready: true });
  ready('foundry');
  assert.throws(() => select(guest.id, 'drydock'), /방장/);
  assert.throws(() => select(host.id, 'bastion'), /이용할 수 없습니다/);
  assert.throws(() => select(host.id, 'unknown'), /등록된/);
  assert.equal(guest.ready, true);
  select(host.id, 'drydock');
  assert.equal(room.snapshot().room.mapId, 'drydock'); assert.equal(guest.ready, false); assert.equal(guest.teamConfirmed, true);
  assert.throws(() => ready('foundry'), /전장이 변경/);
  ready('drydock'); select(host.id, 'drydock'); assert.equal(guest.ready, true);
  room.start(host.id); const firstRound = room.roundId;
  assert.throws(() => select(host.id, 'longrail'), /진행 중/);
  room.finish(); const result = room.result; ready('drydock');
  select(host.id, 'longrail');
  assert.equal(room.world, getMap('drydock')); assert.equal(room.snapshot().room.nextMapId, 'longrail');
  assert.equal(room.summary().mapId, 'longrail');
  assert.equal(room.result, result); assert.equal(room.roundId, firstRound); assert.equal(guest.ready, false);
  ready('longrail'); room.start(host.id);
  assert.equal(room.world, getMap('longrail')); assert.notEqual(room.roundId, firstRound);
  assert.equal(room.snapshot().room.nextMapId, undefined);
  assert.ok([...room.players.values()].every(player => player.spawnId.startsWith('longrail-')));
});

test('hosts can independently select highest and extreme AI, preserving both settings through match start and respawn', () => {
  const { room, host, guest } = fixture();
  for (const difficulty of ['expert', 'extreme']) room.bot(host.id, { teamId: 'red', difficulty });
  const bots = [...room.players.values()].filter((p) => p.isBot);
  assert.deepEqual(bots.map((p) => p.botDifficulty), ['expert', 'extreme']);
  assert.deepEqual(room.snapshot().players.filter((p) => p.isBot).map((p) => p.botDifficulty), ['expert', 'extreme']);
  guest.ready = true; room.start(host.id);
  for (const bot of bots) room.spawn(bot);
  assert.deepEqual(bots.map((p) => p.botDifficulty), ['expert', 'extreme']);
  assert.ok(bots.every((p) => p.hp === 100));
});
