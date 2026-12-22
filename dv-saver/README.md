# DV Saver · @CagyInFilm

> 制作：**@CagyInFilm** — 点击页首抖音 / 小红书图标可进入作者主页

在 iPhone 浏览器里把老 DV / 硬盘摄像机录制的 AVCHD `.MTS` 文件无损转成 MP4。支持一次全选 STREAM 目录并自动筛出全部片段、逐个转换。全程在本机完成，视频不上传。

在线地址：https://cagyj.github.io/dv-saver/

## 使用方法（iPhone）

1. 用读卡器把摄像机 SD 卡插入 iPhone，打开「文件」App，长按 `PRIVATE / AVCHD` →「拷贝」，进入「我的 iPhone」→ 粘贴（先复制到本机，避免读卡器里的文件选不中）
2. 进入 `AVCHD / BDMV / STREAM`，点右上角「选择」→「全选」→「完成」——**不需要逐个挑 .MTS**，元数据文件会自动忽略
3. 用 **Safari** 打开 DV Saver，点「选择 .MTS 文件」，在「浏览」里进「我的 iPhone」→ 同样全选 `STREAM`
   - iPhone 上不提供「选择文件夹」入口（系统限制）；桌面浏览器可用「选择文件夹」或直接拖入 `AVCHD` 目录
4. 页面自动忽略 `.MPL / .CLPI / .BDM` 等元数据，按 `00000.MTS → 00001.MTS …` 列出队列
5. 点「逐个转换为 MP4」，首次使用需下载约 31 MB 转换引擎（从本站加载，不依赖外部 CDN）；转换期间保持页面在前台
6. 完成后点「全部存到『照片』」，在系统分享面板中选「存储视频」；也可对单个片段点「存相册」

## 技术说明

- **串行队列**：每次只把一个片段写入 WASM 内存，转换完立即清理，单段失败不中断后续片段，可单独重试
- **视频流直接复制**（`-c:v copy`），画质零损失
- **音频由 AC-3 转为 AAC**（`-c:a aac -b:a 192k`），解决 iPhone 有画面没声音；无音轨片段也能处理（`-map 0:a?`）
- 单线程 `@ffmpeg/core@0.12.10`，不需 COOP/COEP 响应头，兼容 iOS Safari
- `@ffmpeg/ffmpeg@0.12.10` 的 UMD 脚本（约 4 KB）已内联进 `index.html`，配套 worker 脚本 `814.ffmpeg.js` 与 31 MB 核心自托管于本站；页面打开即具备 `window.FFmpegWASM`，不依赖任何外部 CDN。`@ffmpeg/util` 的 UMD 包在浏览器中会引用未定义的 `exports` / `require`，故未使用，Blob URL 由 `app.js` 内置函数生成
- 限制：单个文件 ≤ 200 MB，单次队列 ≤ 500 MB（建议不超过 20 个片段）；转换期间保持页面在前台

## 免费额度与授权

- 前期开放大量免费名额，每位用户 10 次转换（每成功转换 1 个片段计 1 次）
- 早期邀请码可解锁无限次（客户端信任制）
- 正式收费阶段将引入服务端授权码核验；支付不在本页进行

## 隐私

见 [PRIVACY.md](PRIVACY.md)。

## 许可

本项目自有代码采用 MIT 许可；内联的 `@ffmpeg/ffmpeg`（MIT）、`814.ffmpeg.js`（MIT）与 `vendor/core/` 中的 `@ffmpeg/core`（GPL-2.0-or-later）为第三方开源组件，详见 [LICENSE](LICENSE)。
