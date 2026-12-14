// 一键部署用：不问问题，直接生成一份能跑的 config.json（已有就不动）。
//   node scripts/deploy-kit/make-config.mjs
// 和 src/init.mjs 的区别：init 是交互式向导；这里全部用默认值，之后在网页「系统」页或直接改 config.json。
// 输出最后一行是 JSON：{ "created": true/false, "port": 8787, "key": "…", "rootPath": "…" }，部署脚本读它来打开看板。
import fs from 'node:fs'; import path from 'node:path'; import os from 'node:os'; import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const CFG = path.join(ROOT, 'config.json');
const WIN = process.platform === 'win32';

let cfg, created = false;
if (fs.existsSync(CFG)) {
  cfg = JSON.parse(fs.readFileSync(CFG, 'utf8'));
} else {
  const ex = JSON.parse(fs.readFileSync(path.join(ROOT, 'config.example.json'), 'utf8'));
  cfg = { ...ex };
  // 样例里的占位项：没有就删，免得被当成真配置
  for (const k of ['feishuWebhook', 'nasUrl', 'xHandle', 'site', 'board', 'tunnel', 'extensionId', 'pluginDir']) delete cfg[k];
  cfg.plugin = 'store';
  cfg.driver = 'direct';
  cfg.rootPath = path.join(os.homedir(), WIN ? 'Videos' : 'Movies', '发布工程');
  cfg.chromeProfile = path.join(ROOT, 'chrome-profile');
  cfg.web = { port: +(process.env.MAITIAN_PORT || 8787), key: crypto.randomBytes(12).toString('base64url') };
  // 评论：只采不起草。起草默认调本机 claude 命令行，朋友机器上没有；以后接上 Agent 再开（见 给Agent看.md）
  cfg.comments = { autoDraft: false };
  fs.writeFileSync(CFG, JSON.stringify(cfg, null, 2) + '\n');
  created = true;
}
fs.mkdirSync(cfg.rootPath, { recursive: true });
fs.mkdirSync(path.join(ROOT, 'data'), { recursive: true });
console.log(JSON.stringify({ created, port: cfg.web?.port || 8787, key: cfg.web?.key || '', rootPath: cfg.rootPath }));
