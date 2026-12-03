import { decodeLanSignal, LAN_ANSWER_FRAGMENT, lanAnswerChannelName } from '/shared/peer-lan-signal.js';

const status = document.getElementById('lan-answer-status');
const retry = document.getElementById('lan-answer-retry');
let cancelRequest;

function sendAnswer(id, token) {
  cancelRequest?.();
  const channel = new BroadcastChannel(lanAnswerChannelName(id));
  const requestId = crypto.randomUUID();
  let timer;
  const cancel = cancelRequest = () => { clearTimeout(timer); channel.close(); };
  const finish = (message, retryable = false) => {
    cancel(); cancelRequest = null;
    status.textContent = message; retry.hidden = !retryable;
  };
  channel.onmessage = ({ data }) => {
    if (data?.requestId !== requestId) return;
    if (data.type === 'received') {
      clearTimeout(timer); status.textContent = '방장 탭에서 친구와 직접 연결하는 중입니다…';
      timer = setTimeout(() => finish('연결 확인 시간이 지났습니다. 방장 탭에서 연결 상태를 확인해 주세요.'), 30_000);
    } else if (data.type === 'result') {
      finish(data.ok ? '연결했습니다. 이 탭을 닫고 원래 LAN 방으로 돌아가세요.' : data.message);
    }
  };
  retry.hidden = true; status.textContent = '방장 탭에 응답을 전달하는 중입니다…';
  timer = setTimeout(() => finish('이 초대를 만든 탭을 찾지 못했습니다. 그 탭을 열어 둔 브라우저에서 다시 시도하세요. 초대가 만료됐다면 새 링크가 필요합니다.', true), 4000);
  channel.postMessage({ type: 'answer', requestId, token });
}

function openAnswerLink() {
  cancelRequest?.();
  retry.hidden = true;
  const address = new URL(location.href);
  const token = new URLSearchParams(address.hash.slice(1)).get(LAN_ANSWER_FRAGMENT);
  address.hash = ''; history.replaceState(null, '', address);
  try {
    if (!isSecureContext || typeof BroadcastChannel !== 'function') throw new Error('이 브라우저에서 LAN 응답 링크를 열 수 없습니다.');
    const { id } = decodeLanSignal(token, 'answer');
    retry.onclick = () => sendAnswer(id, token);
    sendAnswer(id, token);
  } catch (error) { status.textContent = error.message; }
}

window.addEventListener('hashchange', openAnswerLink);
openAnswerLink();
