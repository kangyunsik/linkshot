import { decodeLanSignal, LAN_ANSWER_FRAGMENT, LAN_SIGNAL_LENGTH, lanAnswerChannelName } from '/shared/peer-lan-signal.js';

const $ = (id) => document.getElementById(id);
const HOST_STATUS = 'peer-lan-host-status';
const GUEST_STATUS = 'peer-lan-guest-status';

function status(id, text, error = false) {
  const node = $(id); node.textContent = text; node.classList.toggle('offline', error);
}

export class PeerLanDialog {
  constructor(show, createGuest) {
    this.show = show; this.createGuest = createGuest;
    this.dialog = $('peer-lan-dialog');
    this.lobby = $('room-lobby-peer-invite'); this.hostForm = $('peer-lan-host-form');
    this.hostRevision = 0; this.guestRevision = 0;
    $('peer-lan-guest-form').addEventListener('submit', event => { event.preventDefault(); void this.answer(); });
    $('peer-lan-new-invite').addEventListener('click', () => { void this.invite(); });
    $('peer-lan-copy-link').addEventListener('click', () => this.copy($('peer-lan-link'), this.inviteLink));
    $('peer-lan-copy-offer').addEventListener('click', () => this.copy($('peer-lan-link'), this.inviteCode));
    $('peer-lan-copy-answer').addEventListener('click', () => this.copy($('peer-lan-response'), $('peer-lan-response').value, false));
    this.dialog.addEventListener('close', () => {
      if (!this.dialog.open) this.resetGuest();
    });
  }

  async copy(field, text, host = true) {
    if (!text) return;
    const key = host ? 'hostRevision' : 'guestRevision', revision = this[key];
    const statusId = host ? HOST_STATUS : GUEST_STATUS;
    try {
      await navigator.clipboard.writeText(text);
      if (revision === this[key]) status(statusId, '복사했습니다. 함께 플레이할 친구에게만 보내 주세요.');
    } catch {
      if (revision !== this[key]) return;
      field.value = text; field.focus(); field.select(); status(statusId, '자동 복사를 할 수 없습니다. 선택된 내용을 직접 복사해 주세요.', true);
    }
  }

  showInLobby(connection) {
    this.lobby.hidden = !connection;
    if (!connection) return;
    if (this.hostForm.parentElement !== this.lobby) this.lobby.append(this.hostForm);
    if (this.host === connection) return;
    this.host = connection;
    this.clearInvite('친구에게 초대를 보내세요. 받은 응답 링크를 같은 브라우저의 새 탭에서 열면 이 방에 연결됩니다.');
    connection.addEventListener('invite-expired', () => {
      if (this.host === connection) this.clearInvite('초대가 만료되었습니다. 새 초대 코드를 만들어 주세요.', true);
    });
    connection.addEventListener('close', () => {
      if (this.host !== connection) return;
      this.host = null; this.lobby.hidden = true;
      this.clearInvite('');
    }, { once: true });
  }

  openHost(connection, roomName) {
    if (this.host !== connection) return;
    const combat = $('peer-lan-combat-invite');
    if (this.hostForm.parentElement !== combat) combat.append(this.hostForm);
    $('peer-lan-title').textContent = roomName ? `${roomName} · LAN 친구 초대` : 'LAN 친구 초대';
    combat.hidden = false; $('peer-lan-guest-form').hidden = true;
    this.show();
  }

  openGuest(invite = '') {
    this.resetGuest();
    $('peer-lan-title').textContent = 'LAN 초대로 참가';
    $('peer-lan-combat-invite').hidden = true; $('peer-lan-guest-form').hidden = false;
    $('peer-lan-offer').value = invite;
    $('peer-lan-response-panel').hidden = true; $('peer-lan-make-answer').disabled = false;
    status(GUEST_STATUS, '방장이 응답 링크를 열면 해당 방의 대기실에 입장합니다. 로컬 네트워크 접근을 요청하면 허용해 주세요.');
    this.show();
  }

  resetGuest() {
    this.guestRevision++;
    if (this.guest && !this.guest.joined) this.guest.close();
    this.guest = null;
    $('peer-lan-offer').value = ''; $('peer-lan-response').value = '';
  }

  hostBusy(value) {
    const hasInvite = Boolean(this.inviteCode);
    $('peer-lan-exchange').hidden = !hasInvite;
    $('peer-lan-new-invite').textContent = hasInvite ? '새 초대 만들기' : '초대 코드 만들기';
    $('peer-lan-new-invite').disabled = value || !this.host;
    for (const id of ['peer-lan-copy-link', 'peer-lan-copy-offer']) $(id).disabled = value || !hasInvite;
  }

  finishAnswer(ok, message) {
    this.answerReply?.(ok, message);
    this.answerReply = null;
  }

  clearInvite(message, error = false) {
    this.hostRevision++;
    this.finishAnswer(false, message || 'LAN 방이 닫혔습니다.');
    this.answerChannel?.close(); this.answerChannel = null;
    this.inviteLink = this.inviteCode = '';
    $('peer-lan-link').value = '';
    this.hostBusy(false); status(HOST_STATUS, message, error);
  }

  async invite() {
    const host = this.host;
    if (!host) return;
    host.cancelInvite();
    this.clearInvite('초대 준비 중입니다. 로컬 네트워크 접근을 요청하면 허용해 주세요.');
    const revision = this.hostRevision;
    this.hostBusy(true);
    try {
      const token = await host.makeInvite();
      if (revision !== this.hostRevision) return;
      const url = new URL('./', import.meta.url); url.hash = `lan=${token}`;
      const channel = this.answerChannel = new BroadcastChannel(lanAnswerChannelName(decodeLanSignal(token, 'offer').id));
      channel.onmessage = ({ data }) => {
        if (channel !== this.answerChannel || data?.type !== 'answer' || typeof data.requestId !== 'string' || data.requestId.length !== 36 || typeof data.token !== 'string' || data.token.length > LAN_SIGNAL_LENGTH) return;
        const { requestId } = data, reply = (ok, message) => channel.postMessage({ type: 'result', requestId, ok, message });
        if (this.answerReply) { reply(false, '이미 이 초대의 응답을 확인 중입니다.'); return; }
        channel.postMessage({ type: 'received', requestId });
        void this.accept(data.token, reply);
      };
      this.inviteCode = token; this.inviteLink = $('peer-lan-link').value = url.href;
      status(HOST_STATUS, '초대를 보내고, 받은 응답 링크를 방장 탭을 열어 둔 브라우저에서 여세요. 초대는 한 명이 사용하며 5분 동안 유효합니다.');
    } catch (error) {
      if (revision === this.hostRevision) { host.cancelInvite(); this.clearInvite(error.message, true); }
    } finally { if (revision === this.hostRevision) this.hostBusy(false); }
  }

  async accept(token, reply) {
    const host = this.host;
    if (!host || !this.inviteCode) return;
    const revision = ++this.hostRevision;
    this.answerReply = reply;
    this.hostBusy(true); status(HOST_STATUS, '친구와 직접 연결하는 중입니다…');
    try {
      await host.acceptAnswer(token);
      if (revision !== this.hostRevision) return;
      this.finishAnswer(true);
      this.clearInvite('직접 연결했습니다. 다른 친구를 부르려면 초대 코드를 새로 만들어 주세요.');
    } catch (error) {
      if (revision !== this.hostRevision) return;
      this.finishAnswer(false, error.message);
      if (host.hasPendingInvite) status(HOST_STATUS, error.message, true);
      else this.clearInvite(error.message, true);
    } finally { if (revision === this.hostRevision) this.hostBusy(false); }
  }

  async answer() {
    const revision = ++this.guestRevision;
    const button = $('peer-lan-make-answer');
    button.disabled = true; $('peer-lan-response-panel').hidden = true;
    status(GUEST_STATUS, '응답 링크를 만드는 중입니다…');
    try {
      this.guest?.close();
      const guest = this.guest = this.createGuest();
      guest.addEventListener('close', event => {
        if (revision !== this.guestRevision) return;
        button.disabled = false; $('peer-lan-response').value = ''; $('peer-lan-response-panel').hidden = true;
        if (event.reason) status(GUEST_STATUS, event.reason, true);
      }, { once: true });
      const response = await guest.answerInvite($('peer-lan-offer').value);
      if (revision !== this.guestRevision || guest.readyState === 3) return;
      const url = new URL('./lan-answer.html', import.meta.url); url.hash = `${LAN_ANSWER_FRAGMENT}=${response}`;
      $('peer-lan-response').value = url.href; $('peer-lan-response-panel').hidden = false;
      status(GUEST_STATUS, '응답 링크를 방장에게 보내고 서로 연결될 때까지 이 탭을 열어 두세요.');
    } catch (error) {
      if (revision !== this.guestRevision) return;
      this.guest?.close(); button.disabled = false; status(GUEST_STATUS, error.message, true);
    }
  }
}
