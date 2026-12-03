import { test, expect } from '@playwright/test';

const testUrl = process.env.BROWSER_LAN_TEST_URL || `http://127.0.0.1:${Number(process.env.PREVIEW_PORT) || 4173}/`;

test('browser LAN accepts response links in the host browser, changes the lobby map, and allows late invites', async ({ browser }) => {
  test.setTimeout(100_000);
  const contexts = [], faults = [];
  function monitor(page) {
    page.on('pageerror', error => faults.push(error.message));
    page.on('websocket', socket => faults.push(socket.url()));
    page.on('request', request => {
      if (request.url().startsWith('http') && (!request.url().startsWith(testUrl) || new URL(request.url()).pathname.includes('/api/'))) faults.push(request.url());
    });
    page.on('response', response => { if (response.status() >= 400) faults.push(`${response.status()} ${response.url()}`); });
    return page;
  }
  async function participant(name) {
    const context = await browser.newContext({ viewport: { width: 1366, height: 768 }, reducedMotion: 'reduce' });
    contexts.push(context);
    if (!process.env.BROWSER_LAN_TEST_URL) await context.route('**/runtime-config.js', route => route.fulfill({
      contentType: 'text/javascript', body: "export const APP_MODE = 'solo'; export const PROFILE_STORAGE = 'browser'; export const BROWSER_LAN_ENABLED = true;",
    }));
    await context.addInitScript(name => {
      if (!['http:', 'https:'].includes(location.protocol)) return;
      localStorage.setItem('sector07-name', name);
      localStorage.setItem('sector07-settings', JSON.stringify({ volume: 0, quality: 'low' }));
      const RTC = window.RTCPeerConnection;
      window.__lanPeers = [];
      window.RTCPeerConnection = class extends RTC {
        constructor(options) { super(options); window.__lanPeers.push(this); }
      };
    }, name);
    return monitor(await context.newPage());
  }
  try {
    const host = await participant('LAN HOST'), guest = await participant('LAN GUEST');
    await host.goto(testUrl);
    await expect(host.getByText('SOLO READY · LOCAL SIMULATION')).toBeVisible();
    await host.getByRole('tab', { name: 'LAN 대전', exact: true }).click();
    await expect(host.locator('#join-section')).toBeHidden();
    await host.locator('#create-button').click();
    await expect(host.locator('#room-password')).toBeHidden();
    await host.locator('#room-title').fill('BROWSER LAN TEST');
    await host.locator('#bots-minus').click(); await host.locator('#bots-minus').click();
    await host.locator('#room-create-confirm').click();
    await expect(host.locator('#room-lobby-roster')).toContainText('LAN HOST / 방장 / 나');
    const invitePanel = host.getByRole('region', { name: '이 방에 친구 초대' });
    const roomInviteLink = invitePanel.locator('#peer-lan-link');
    await expect(host.locator('#room-lobby-title')).toHaveText('BROWSER LAN TEST');
    await expect(host.locator('#room-lobby-meta')).toContainText('1/16 슬롯');
    await expect(host.locator('#game-shell')).toBeHidden();
    await invitePanel.getByRole('button', { name: '초대 코드 만들기', exact: true }).click();
    await expect(roomInviteLink).toHaveValue(/#lan=LSLAN1\./);
    await expect(host.locator('#peer-lan-dialog')).toBeHidden();
    const link = await roomInviteLink.inputValue();
    expect(link.startsWith(`${testUrl}#lan=`)).toBe(true);
    await guest.goto(link);
    await expect(guest.locator('#peer-lan-dialog')).toBeVisible();
    expect(new URL(guest.url()).hash).toBe('');
    await guest.locator('#peer-lan-make-answer').click();
    await expect(guest.locator('#peer-lan-response')).toHaveValue(/\/lan-answer\.html#lan-answer=LSLAN1\./);
    expect(await host.locator('[data-member]').count()).toBe(1);
    const replyTab = monitor(await host.context().newPage()), answer = await guest.locator('#peer-lan-response').inputValue();
    await replyTab.goto(answer.slice(0, -20));
    await expect(replyTab.locator('#lan-answer-status')).toContainText('유효한');
    await replyTab.goto(answer);
    await expect(replyTab.locator('#lan-answer-status')).toContainText('원래 LAN 방', { timeout: 27_000 });
    expect(new URL(replyTab.url()).hash).toBe('');
    await replyTab.close();
    await expect(guest.locator('#room-lobby-title')).toHaveText('BROWSER LAN TEST', { timeout: 27_000 });
    await expect(guest.locator('#room-lobby-peer-invite')).toBeHidden();
    await expect(guest.locator('#game-shell')).toBeHidden();
    await expect(host.locator('#room-lobby-dialog')).toBeVisible();
    await expect(host.locator('#room-lobby-roster')).toContainText('LAN GUEST');
    await expect(guest.locator('#room-lobby-map-form')).toBeHidden();
    await guest.locator('#room-lobby-action').click();
    await expect(host.locator('#room-lobby-action')).toBeEnabled();
    await host.getByLabel('전장 변경').selectOption('longrail');
    await host.getByRole('button', { name: '전장 적용', exact: true }).click();
    await expect(guest.locator('#room-lobby-meta')).toContainText('LONGRAIL 12');
    await expect(host.locator('#room-lobby-action')).toBeDisabled();
    await expect(guest.locator('#room-lobby-action')).toHaveText('준비 완료');

    const second = await participant('LAN SECOND');
    for (const page of [host, guest]) {
      expect(await page.evaluate(() => window.__lanPeers.filter(pc => pc.connectionState !== 'closed').map(pc => ({ state: pc.connectionState, servers: pc.getConfiguration().iceServers })))).toEqual([{ state: 'connected', servers: [] }]);
    }
    await invitePanel.getByRole('button', { name: '초대 코드 만들기', exact: true }).click();
    await expect(roomInviteLink).toHaveValue(/#lan=LSLAN1\./);
    const secondLink = new URL(await roomInviteLink.inputValue());
    expect(secondLink.href).not.toBe(link);

    await expect(host.locator('#room-lobby-action')).toBeDisabled();
    await guest.locator('#room-lobby-action').click();
    await expect(host.locator('#room-lobby-action')).toBeEnabled();
    await host.locator('#room-lobby-action').click();
    for (const page of [host, guest]) {
      await expect(page.locator('#pause-overlay')).toBeVisible({ timeout: 25_000 });
      await expect(page.locator('#hud-connection-kind')).toHaveText('LAN · P2P');
      await expect(page.locator('#hud-map-name')).toHaveText('LONGRAIL 12');
    }
    await expect(guest.locator('#copy-invite')).toBeHidden();
    await host.locator('#copy-invite').click();
    const combatInvite = host.locator('#peer-lan-dialog');
    await expect(combatInvite.getByRole('heading')).toHaveText('BROWSER LAN TEST · LAN 친구 초대');
    await expect(combatInvite.locator('#peer-lan-link')).toHaveValue(secondLink.href);
    await expect(combatInvite.locator('#peer-lan-answer')).toHaveCount(0);

    await second.goto(testUrl);
    await expect(second.getByText('SOLO READY · LOCAL SIMULATION')).toBeVisible();
    await second.getByRole('tab', { name: 'LAN 대전', exact: true }).click();
    await second.locator('#room-browser-button').click();
    await second.locator('#peer-lan-offer').fill(new URLSearchParams(secondLink.hash.slice(1)).get('lan'));
    await second.locator('#peer-lan-make-answer').click();
    await expect(second.locator('#peer-lan-response')).toHaveValue(/\/lan-answer\.html#lan-answer=LSLAN1\./);
    const lateReply = monitor(await host.context().newPage());
    await lateReply.goto(await second.locator('#peer-lan-response').inputValue());
    await expect(lateReply.locator('#lan-answer-status')).toContainText('원래 LAN 방', { timeout: 27_000 });
    await lateReply.close();
    await expect(second.locator('#room-lobby-roster')).toContainText('LAN SECOND / 나', { timeout: 27_000 });
    await expect(second.locator('#room-lobby-title')).toHaveText('BROWSER LAN TEST');
    await expect(second.locator('#room-lobby-action')).toHaveText('전장 입장');
    await expect(second.locator('#game-shell')).toBeHidden();
    await host.getByLabel('LAN 초대 닫기').click();
    await second.locator('#room-lobby-action').click();
    await expect(second.locator('#pause-overlay')).toBeVisible({ timeout: 25_000 });
    await guest.locator('#resume-button').click();
    await expect.poll(() => guest.evaluate(() => document.pointerLockElement?.id)).toBe('game-canvas');
    await guest.mouse.down(); await expect(guest.locator('#hud-ammo')).not.toHaveText('30'); await guest.mouse.up();
    await host.close();
    await expect(guest.locator('#lobby')).toBeVisible({ timeout: 25_000 });
    await expect(guest.getByText(/방장이 나가 LAN 방이 종료/)).toBeVisible();
    await guest.getByRole('tab', { name: '혼자 연습', exact: true }).click();
    await expect(guest.getByText('SOLO READY · LOCAL SIMULATION')).toBeVisible();
    expect(faults).toEqual([]);
  } finally { for (const context of contexts) await context.close(); }
});
