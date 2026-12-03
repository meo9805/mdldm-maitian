// 看门狗：守护进程还在、但网页不响应（主线程卡死）时把它重启。
// launchd 每 5 分钟跑一次（scripts/install-launchd.sh 装）。连续 2 次探测没响应才动手；
// 守护进程没在跑（用户自己停了）不管；它正在同步跑 hub run 子进程时只记日志不重启。
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
export const FAILS_TO_RESTART = 2;

// 纯判断：这一次探测之后要做什么
export function decide({ running, responded, fails, busyChild }) {
  if (!running) return { action: 'idle', fails: 0 };
  if (responded) return { action: 'ok', fails: 0 };
  const n = fails + 1;
  if (n < FAILS_TO_RESTART) return { action: 'wait', fails: n };
  if (busyChild) return { action: 'busy', fails: n };
  return { action: 'restart', fails: 0 };
}

const stamp = () => new Date().toLocaleString('zh-CN', { hour12: false });
const say = (m) => console.log(`${stamp()} ${m}`);

function daemonPid(target) {
  try {
    const out = execFileSync('launchctl', ['print', target], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
    return /state = running/.test(out) ? +(out.match(/\bpid = (\d+)/) || [])[1] || 0 : 0;
  } catch { return 0; }
}

async function probe(port) {
  try { await fetch(`http://127.0.0.1:${port}/`, { redirect: 'manual', signal: AbortSignal.timeout(15000) }); return true; }
  catch { return false; }
}

function busyChild(pid) {
  try { return /hub\.mjs\s+run\b/.test(execFileSync('pgrep', ['-lf', '-P', String(pid)], { encoding: 'utf8' })); }
  catch { return false; }
}

function lastLogLine() {
  try {
    const f = path.join(process.env.MAITIAN_LOGS || path.join(process.env.HOME, 'Library/Logs/maitian'), 'daemon.log');
    const st = fs.statSync(f), fd = fs.openSync(f, 'r'), len = Math.min(st.size, 4096), buf = Buffer.alloc(len);
    fs.readSync(fd, buf, 0, len, st.size - len); fs.closeSync(fd);
    const lines = buf.toString('utf8').trim().split('\n').filter(l => !/ExperimentalWarning|--trace-warnings/.test(l));
    const line = (lines.pop() || '').replace(/([?&]key=)[^&\s]+/g, '$1***');   // 网页口令不进通知
    return { line: line.slice(0, 200), at: st.mtime.toLocaleString('zh-CN', { hour12: false }) };
  } catch { return null; }
}

async function main() {
  const cfgFile = process.env.MAITIAN_CONFIG || path.join(ROOT, 'config.json');
  const config = JSON.parse(fs.readFileSync(cfgFile, 'utf8'));
  if (!config.web) return;
  const port = config.web.port || 8787;
  const target = `gui/${process.getuid()}/${process.env.MAITIAN_LABEL || 'com.maitian'}.daemon`;
  const stateFile = path.join(ROOT, 'data', 'watchdog.json');
  let state = {}; try { state = JSON.parse(fs.readFileSync(stateFile, 'utf8')); } catch {}

  const pid = daemonPid(target);
  const responded = pid ? await probe(port) : false;
  const d = decide({ running: !!pid, responded, fails: state.fails || 0, busyChild: pid && !responded ? busyChild(pid) : false });
  fs.mkdirSync(path.dirname(stateFile), { recursive: true });
  fs.writeFileSync(stateFile, JSON.stringify({ fails: d.fails, checkedAt: Date.now(), last: d.action }));

  if (d.action === 'wait') say(`网页 ${port} 没响应（第 ${d.fails} 次），下次再看`);
  if (d.action === 'busy') say(`网页 ${port} 连续 ${d.fails} 次没响应，但守护进程在跑 hub run，先不重启`);
  if (d.action !== 'restart') return;

  const last = lastLogLine();
  say(`网页 ${port} 连续 ${FAILS_TO_RESTART} 次没响应，重启守护进程（pid ${pid}）；日志最后一条 ${last ? `${last.at}：${last.line}` : '读不到'}`);
  try { process.kill(pid, 'SIGKILL'); } catch {}
  await new Promise(r => setTimeout(r, 2000));
  try { execFileSync('launchctl', ['kickstart', target], { stdio: 'ignore' }); } catch (e) { say('kickstart 失败：' + e.message); }
  await new Promise(r => setTimeout(r, 10000));
  const back = await probe(port);
  say(back ? '重启后网页已响应' : '重启后网页暂未响应，下次再看');
  const { notify } = await import('./feishu.mjs');
  await notify(`🐕 麦田看板约 ${FAILS_TO_RESTART * 5} 分钟没响应，看门狗已重启守护进程${back ? '，网页已恢复' : '，网页还没起来'}${last ? `\n卡住前日志最后一条（${last.at}）：${last.line}` : ''}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(e => { say('看门狗出错：' + e.message); process.exitCode = 1; });
}
