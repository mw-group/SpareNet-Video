# video

一句话生成多镜头短视频的制作服务。生成模型调用外部 API，本库自己实现制作流程、画布、一致性处理、点数计费、技能与模板。

- 设计文档：`docs/设计.md`
- 开发清单：`docs/开发清单.md`

## 约定

- 网站：React + Tailwind（与 game 库相同的做法）。
- 账号：共用 SpareNets 的用户，本库不做注册。本库自己的数据表一律加 `video_` 前缀。
- 代码注释用英文。提交说明用中文。
- 密钥不进库。付费 API 的调用在调试通过之前不交给使用者运行。

## 运行

需要 Node 22.18 以上（这台 Mac 上用 Node 24）。

```
cd web
npm install
npm run dev
```

打开 http://127.0.0.1:37830 。接口和网站在同一个地址，数据在 `.data/video.db`（不进库）。开发时用的是替身模型，不调用任何付费接口。

## 测试

```
node --test server/test.ts
```

## 真实模型（可选）

不做任何设置时，所有模型都是替身，不花钱。要用真实模型，在 `video/` 下建 `.env`（不会进 git）：

```
VIDEO_TEXT=claude
VIDEO_IMAGE=openai
VIDEO_COMFY_URL=http://<ComfyUI 的地址>:8188
VIDEO_COMPOSE=ffmpeg
VIDEO_SPEND_LIMIT_USD=3
```

- key 从 `~/keys/game-anthropic.key` 和 `~/keys/game-openai.key` 读，不会打印，也不会进数据库。
- `VIDEO_SPEND_LIMIT_USD` 是文字和图片两家合计的花费上限，不设就不会调用它们。已花的钱记在 `video_spend` 表里。
- 文字模型用到 `@anthropic-ai/sdk`，在 `video/` 下执行一次 `npm install`。合成需要本机有 ffmpeg。
- 改了 `.env` 或 `server/` 下的文件后要重启 `npm run dev`。

## 后台

管理员登录后页面右上角出现“后台”入口（地址 `/admin`）。谁是管理员由 `.env` 里的 `VIDEO_ADMINS` 决定，多个邮箱用逗号分隔；不写时开发环境默认 `admin@dev.local`。花费上限 `VIDEO_SPEND_LIMIT_USD` 只能在 `.env` 里改，后台只显示。
