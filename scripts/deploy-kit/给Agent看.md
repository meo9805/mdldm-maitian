# 给 Agent 看：怎么调度这台电脑上的麦田

这台电脑已经用「一键部署」装好了麦田（自媒体多平台发布中控）。你（Agent，不管底下是 DeepSeek 还是别的模型）负责：看片写文案、生成发布工程、让麦田去各平台填表、查状态和数据。平台上的最后一下「发布」由人点。

## 位置

| 东西 | Mac | Windows |
|---|---|---|
| 麦田程序 | `~/maitian/mdldm-maitian` | `%USERPROFILE%\maitian\mdldm-maitian` |
| Node（部署时如果系统没有，会下载到这里） | `~/maitian/node/bin/node` | `%USERPROFILE%\maitian\node\node.exe` |
| 看板地址和口令 | `~/maitian/麦田看板地址.txt` | `%USERPROFILE%\maitian\麦田看板地址.txt` |
| 配置 | 程序目录下 `config.json` | 同左 |
| 发布工程根目录 | `config.json` 的 `rootPath`（默认 `~/Movies/发布工程`） | 默认 `%USERPROFILE%\Videos\发布工程` |

下面命令里的 `node` 指上表里能用的那个；命令都在程序目录里跑。

## 先读

1. 程序目录下的 `AGENTS.md`：命令全表、架构、红线。
2. `skills/maitian-publish/SKILL.md`：发布流程（看片 → 写「发布素材.md」→ 生成 `publish.json` → 校验）。如果你的 Agent 框架支持 skill，把这个目录整个拷（或链接）进你自己的 skill 目录；不支持就把它当操作手册读。

## 一期视频从成片到发出去

```bash
node src/make-publish.mjs <发布素材.md> <工程目录>   # 生成 publish.json
node src/validate.mjs <工程目录>                    # 校验字数、封面、禁词、faststart
node src/hub.mjs plan <工程目录>                    # 登记进麦田
node src/hub.mjs run <工程目录>                     # 让专用 Chrome 去各平台填表
node src/hub.mjs status [期号]                      # 看每个平台到哪一步了
```

国内平台（B站、抖音、小红书、视频号）填完停在「待你点发布」，告诉人去专用 Chrome 里点；麦田之后自己取链接、采数据。

## 只读的常用命令

```bash
node src/hub.mjs doctor            # 只检查各平台登录态，不上传不填写
node src/hub.mjs status --logs
node src/hub.mjs metrics [期号]
node src/hub.mjs followers
```

## 红线

- 国内平台只填写，不替人点最终「发布」。
- 评论只读：不发回复、不私信、不点赞。
- `config.json`（含网页口令）和 `chrome-profile/`（各平台登录态）不外传、不上传到任何地方。
- `login`、`run`、`metrics`、`followers`、`comments`、`doctor` 会动专用 Chrome 和已登录的后台；不是人要求的就别为了「试试」去跑。

## 以后想让 Agent 起草评论回复

部署时关掉了（`config.json` 里 `"comments": { "autoDraft": false }`），因为默认起草调的是 Claude 命令行。接上你自己的模型时，把 `config.comments.draftCommand` 设成一条命令的参数数组（例如 `["python3", "/path/draft.py"]`）：它从标准输入读提示、往标准输出写一句回复，人设和语气要求写在这条命令自己里面（详见 `src/comments-draft.mjs`），再把 `autoDraft` 改成 `true`。
