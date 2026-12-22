(() => {
  "use strict";

  const FREE_QUOTA = 10;
  const MAX_BYTES = 200 * 1024 * 1024;
  const MAX_TOTAL_BYTES = 500 * 1024 * 1024;
  const STORAGE_KEY = "dvsaver_usage_v1";
  // 核心优先从本站加载（不依赖外部 CDN，国内网络稳定）；公网 CDN 仅作回退
  const CORE_SOURCES = [
    "./vendor/core",
    "https://cdn.jsdelivr.net/npm/@ffmpeg/core@0.12.10/dist/umd",
    "https://unpkg.com/@ffmpeg/core@0.12.10/dist/umd"
  ];
  const VIDEO_EXT = /\.(mts|m2ts|ts)$/i;
  const UA = navigator.userAgent;
  const IS_IOS = /iPad|iPhone|iPod/i.test(UA) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  const IS_ANDROID = /Android/i.test(UA);
  const IS_IOS_THIRD_PARTY = IS_IOS && /CriOS|FxiOS|EdgiOS|OPiOS/i.test(UA);
  const IS_DESKTOP = !IS_IOS && !IS_ANDROID;

  // 早期邀请码的哈希集合（Phase 0 信任制，不作为强安全边界）
  const EARLY_CODE_HASHES = new Set([
    "HA5ARU",
    "1BGND1R",
    "1BQMYQQ"
  ]);

  const $ = (id) => document.getElementById(id);
  const ui = {
    notice: $("browserNotice"),
    iosNotice: $("iosNotice"),
    iosGuide: $("iosGuide"),
    dropzone: $("dropzone"),
    dirInput: $("dirInput"),
    fileInput: $("fileInput"),
    fileLabel: $("fileLabel"),
    pickDirBtn: $("pickDirBtn"),
    pickFilesBtn: $("pickFilesBtn"),
    queueBlock: $("queueBlock"),
    queueSummary: $("queueSummary"),
    queueList: $("queueList"),
    queueNote: $("queueNote"),
    clearBtn: $("clearBtn"),
    convertBtn: $("convertBtn"),
    statusBlock: $("statusBlock"),
    statusText: $("statusText"),
    statusPercent: $("statusPercent"),
    barFill: $("barFill"),
    resultBlock: $("resultBlock"),
    shareAllBtn: $("shareAllBtn"),
    downloadAllBtn: $("downloadAllBtn"),
    resultHint: $("resultHint"),
    modeDesc: $("modeDesc"),
    modeCompat: $("modeCompat"),
    modeFast: $("modeFast"),
    alert: $("alert"),
    quotaText: $("quotaText"),
    codeBtn: $("codeBtn")
  };

  let queue = [];
  let busy = false;
  let convertMode = "compat"; // compat：去隔行重编码（默认）；fast：原画直拷
  let ffmpegInstance = null;
  let loadPromise = null;
  let activeIndex = 0;
  let activeTotal = 0;

  function readUsage() {
    try {
      return JSON.parse(localStorage.getItem(STORAGE_KEY) || '{"used":0,"unlocked":false}');
    } catch {
      return { used: 0, unlocked: false };
    }
  }

  function writeUsage(state) {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch { /* 隐私模式忽略 */ }
  }

  function renderQuota() {
    const s = readUsage();
    ui.quotaText.textContent = s.unlocked
      ? "已解锁无限次"
      : `剩余免费次数：${Math.max(0, FREE_QUOTA - s.used)} / ${FREE_QUOTA}`;
  }

  function remainingQuota() {
    const s = readUsage();
    return s.unlocked ? Infinity : Math.max(0, FREE_QUOTA - s.used);
  }

  function canConvert() {
    return remainingQuota() > 0;
  }

  function showAlert(message) {
    ui.alert.textContent = message || "";
    ui.alert.hidden = !message;
  }

  function setStatus(text, percent) {
    ui.statusBlock.hidden = false;
    ui.statusText.textContent = text;
    ui.statusPercent.textContent = percent == null ? "" : `${Math.round(percent)}%`;
    ui.barFill.style.width = percent == null ? "0%" : `${Math.max(0, Math.min(100, percent))}%`;
  }

  function formatMB(bytes) {
    return (bytes / 1024 / 1024).toFixed(1) + " MB";
  }

  function baseName(name) {
    return name.replace(/\.[^.]+$/, "");
  }

  // 输出写入当前日期，避免沿用 DV 原始拍摄日期导致存进照片后排在很早的年份
  function utcStamp(date) {
    return date.toISOString().replace(/\.\d{3}Z$/, "Z");
  }

  function localQuickTimeStamp(date) {
    const pad = (n) => String(n).padStart(2, "0");
    const offset = -date.getTimezoneOffset();
    const sign = offset >= 0 ? "+" : "-";
    const abs = Math.abs(offset);
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T` +
      `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}` +
      `${sign}${pad(Math.floor(abs / 60))}${pad(abs % 60)}`;
  }

  function savedHint() {
    if (IS_IOS) {
      return IS_IOS_THIRD_PARTY
        ? "iPhone 上 Chrome 的文件分享不稳定。若已选「存储视频」，请到「照片 → 最近项目」顶部（今天）查看；若未成功，请改用 Safari 打开本页，或在「文件 → 下载」中点共享 →「存储视频」。"
        : "若已选「存储视频」，请打开「照片 → 最近项目」顶部（今天）查看今天导入的视频。";
    }
    if (IS_ANDROID) {
      return "在分享面板中选「图库 / Google 相册」即可；若未出现，可先「全部下载」，再在文件管理器中打开一次视频让相册收录。";
    }
    return "桌面端请直接下载 MP4；在 iPhone 上用 Safari 打开本页可一键存到「照片」。";
  }

  function naturalCompare(a, b) {
    return a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" });
  }

  function checkBrowser() {
    const ua = navigator.userAgent;
    if (/MicroMessenger|WeChat/i.test(ua)) {
      ui.notice.textContent = "请点右上角「…」→「在 Safari 中打开」，微信内置浏览器不支持保存视频。";
      ui.notice.hidden = false;
      return;
    }
    if (/iPad|iPhone|iPod/i.test(ua)) {
      document.body.classList.add("ios");
      ui.iosNotice.hidden = false;
      ui.iosGuide.hidden = false;
    }
  }

  function clearQueue() {
    queue.forEach((item) => {
      if (item.resultUrl) URL.revokeObjectURL(item.resultUrl);
    });
    queue = [];
    ui.queueBlock.hidden = true;
    ui.resultBlock.hidden = true;
    ui.statusBlock.hidden = true;
    ui.queueNote.hidden = true;
    ui.fileLabel.textContent = "选择 .MTS 文件";
    ui.convertBtn.disabled = true;
    ui.dirInput.value = "";
    ui.fileInput.value = "";
  }

  function renderQueue() {
    ui.queueList.textContent = "";
    const total = queue.length;
    const totalSize = queue.reduce((sum, item) => sum + item.size, 0);
    const ready = queue.filter((item) => item.status === "waiting" && item.size <= MAX_BYTES).length;
    ui.queueSummary.textContent = `共 ${total} 个片段 · ${formatMB(totalSize)}`;

    queue.forEach((item, index) => {
      const li = document.createElement("li");
      li.className = "queue-item" + (item.status === "running" ? " active" : "");

      const name = document.createElement("span");
      name.className = "q-name";
      name.textContent = item.name;
      name.title = item.path || item.name;

      const meta = document.createElement("span");
      meta.className = "q-meta";

      const size = document.createElement("span");
      size.textContent = formatMB(item.size);

      const state = document.createElement("span");
      state.className = "q-state " + item.status;
      const labels = {
        waiting: "等待中",
        running: "转换中",
        done: "完成",
        failed: "失败",
        skipped: "跳过"
      };
      state.textContent = labels[item.status] || item.status;

      meta.appendChild(size);
      meta.appendChild(state);

      if (item.status === "done") {
        const save = document.createElement("button");
        save.type = "button";
        save.className = "q-save";
        save.textContent = IS_DESKTOP ? "下载" : "存相册";
        save.addEventListener("click", () => shareOne(item));
        meta.appendChild(save);
      } else if (item.status === "failed" || item.status === "skipped") {
        const retry = document.createElement("button");
        retry.type = "button";
        retry.className = "q-save";
        retry.textContent = "重试";
        retry.addEventListener("click", () => {
          if (busy) return;
          if (item.resultUrl) URL.revokeObjectURL(item.resultUrl);
          item.resultUrl = null;
          item.resultFile = null;
          item.error = null;
          item.status = "waiting";
          showAlert("");
          renderQueue();
        });
        meta.appendChild(retry);
      }

      li.appendChild(name);
      li.appendChild(meta);
      ui.queueList.appendChild(li);
    });

    const quota = remainingQuota();
    const notes = [];
    if (ready > quota) {
      notes.push(`剩余免费次数 ${quota} 次，本次将转换前 ${quota} 个片段，其余跳过；输入兑换码可解锁无限次。`);
    }
    if (queue.some((item) => item.size > MAX_BYTES)) {
      notes.push("单个超过 200 MB 的片段已跳过，手机浏览器内存可能不足。");
    }
    ui.queueNote.textContent = notes.join(" ");
    ui.queueNote.hidden = notes.length === 0;

    ui.convertBtn.disabled = busy || ready === 0 || quota === 0;
    ui.resultBlock.hidden = busy || !queue.some((item) => item.status === "done");
  }

  function normalizeEntries(raw) {
    const byKey = new Map();
    const extRank = { mts: 0, m2ts: 1, ts: 2 };

    for (const entry of raw) {
      const file = entry.file;
      const path = entry.path || file.name || "";
      const name = path.split("/").pop() || "";
      if (!VIDEO_EXT.test(name)) continue;
      if (name.startsWith("._") || /__MACOSX/i.test(path)) continue;

      const ext = name.split(".").pop().toLowerCase();
      const key = baseName(name).toLowerCase();
      const candidate = {
        file,
        name,
        path,
        size: file.size,
        extRank: extRank[ext] ?? 3,
        inStream: /\/STREAM\//i.test(path) ? 0 : 1
      };
      const prev = byKey.get(key);
      if (!prev || candidate.extRank < prev.extRank ||
          (candidate.extRank === prev.extRank && candidate.inStream < prev.inStream)) {
        byKey.set(key, candidate);
      }
    }

    const items = Array.from(byKey.values())
      .sort((a, b) => naturalCompare(a.name, b.name) || a.path.localeCompare(b.path))
      .map((item) => ({
        file: item.file,
        name: item.name,
        path: item.path,
        size: item.size,
        status: "waiting",
        resultFile: null,
        resultUrl: null,
        error: null
      }));

    const total = items.reduce((sum, item) => sum + item.size, 0);
    if (items.length === 0) {
      const picked = raw.length ? [...new Set(raw.map((e) => {
        const n = (e.path || e.file?.name || "").split("/").pop();
        return n.includes(".") ? "." + n.split(".").pop().toUpperCase() : "未知类型";
      }))].slice(0, 4).join("、") : "空";
      throw new Error(`没有找到 .MTS 视频（本次选中：${picked}）。请进入 PRIVATE/AVCHD/BDMV/STREAM，点右上角「选择」全选该目录，再回到本页全选即可。`);
    }
    if (total > MAX_TOTAL_BYTES) {
      throw new Error(`本次选中 ${formatMB(total)}，超过单次 500 MB 上限，请分批选择（每次不超过 20 个片段）。`);
    }
    return items;
  }

  function applyEntries(raw) {
    showAlert("");
    try {
      queue = normalizeEntries(raw);
    } catch (error) {
      showAlert(error.message);
      return;
    }
    ui.fileLabel.textContent = `${queue.length} 个片段已就绪`;
    ui.queueBlock.hidden = false;
    ui.statusBlock.hidden = true;
    renderQueue();
  }

  function entriesFromFileList(fileList) {
    return Array.from(fileList).map((file) => ({
      file,
      path: file.webkitRelativePath || file.name
    }));
  }

  async function readEntry(entry, parentPath, out) {
    if (entry.isFile) {
      const file = await new Promise((resolve, reject) => entry.file(resolve, reject));
      out.push({ file, path: parentPath ? parentPath + "/" + file.name : file.name });
      return;
    }
    if (!entry.isDirectory) return;
    const reader = entry.createReader();
    const dirPath = parentPath ? parentPath + "/" + entry.name : entry.name;
    let batch;
    do {
      batch = await new Promise((resolve, reject) => reader.readEntries(resolve, reject));
      for (const child of batch) {
        await readEntry(child, dirPath, out);
      }
    } while (batch.length > 0);
  }

  async function loadBlobURL(url, mime, timeoutMs = 60000) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      const res = await fetch(url, { signal: ctrl.signal });
      if (!res.ok) throw new Error("HTTP " + res.status);
      return URL.createObjectURL(new Blob([await res.blob()], { type: mime }));
    } finally {
      clearTimeout(timer);
    }
  }

  async function loadFFmpeg() {
    if (ffmpegInstance) return ffmpegInstance;
    if (loadPromise) return loadPromise;

    loadPromise = (async () => {
      if (!window.FFmpegWASM || typeof window.FFmpegWASM.FFmpeg !== "function") {
        throw new Error("引擎脚本未加载（请刷新页面重试；若仍失败请检查是否拦截了本站脚本）。");
      }
      const { FFmpeg } = window.FFmpegWASM;
      const instance = new FFmpeg();
      instance.on("progress", ({ progress }) => {
        if (activeTotal > 0 && Number.isFinite(progress)) {
          const p = ((activeIndex + Math.min(1, Math.max(0, progress))) / activeTotal) * 100;
          setStatus(`正在转换 ${activeIndex + 1}/${activeTotal} · ${queue[activeIndex]?.name || ""}`, p);
        }
      });

      let lastError;
      for (const base of CORE_SOURCES) {
        try {
          setStatus("正在加载转换引擎（首次约 32 MB）…", 5);
          const coreURL = await loadBlobURL(`${base}/ffmpeg-core.js`, "text/javascript");
          const wasmURL = await loadBlobURL(`${base}/ffmpeg-core.wasm`, "application/wasm");
          await instance.load({ coreURL, wasmURL });
          ffmpegInstance = instance;
          return instance;
        } catch (error) {
          lastError = error;
        }
      }
      throw new Error("转换引擎加载失败（" + (lastError?.message || "网络超时") + "），请检查网络后重试。");
    })();

    try {
      return await loadPromise;
    } catch (error) {
      loadPromise = null;
      throw error;
    }
  }

  async function convertOne(ff, item, step, planned) {
    activeIndex = step;
    activeTotal = planned;
    item.status = "running";
    renderQueue();
    setStatus(`正在转换 ${step + 1}/${planned} · ${item.name}`, 0);

    const input = "input.mts";
    const output = "output.mp4";
    const now = new Date();
    const nowUTC = utcStamp(now);
    const nowLocal = localQuickTimeStamp(now);
    let data = null;
    try {
      await ff.writeFile(input, new Uint8Array(await item.file.arrayBuffer()));
      // 兼容模式：AVCHD 多为 1080i 隔行 H.264，直拷进 MP4 会让 Chrome / iOS 硬解绿屏。
      // 去隔行 + 限制 1280 宽 + 重编码为 progressive yuv420p，全平台可播；极速模式保留原画直拷。
      const videoArgs = convertMode === "compat"
        ? [
            "-vf", "yadif=0:-1:0,scale='min(1280,iw)':-2,setsar=1",
            "-c:v", "libx264", "-preset", "ultrafast", "-crf", "22",
            "-pix_fmt", "yuv420p", "-profile:v", "main", "-level", "4.0"
          ]
        : ["-c:v", "copy"];
      const code = await ff.exec([
        "-y",
        "-i", input,
        "-map", "0:v:0",
        "-map", "0:a?",
        "-map_metadata", "-1",
        ...videoArgs,
        "-c:a", "aac",
        "-b:a", "192k",
        "-metadata", `creation_time=${nowUTC}`,
        "-metadata:s:v:0", `creation_time=${nowUTC}`,
        "-metadata", `com.apple.quicktime.creationdate=${nowLocal}`,
        "-movflags", "+faststart+use_metadata_tags",
        output
      ]);
      if (code !== 0) throw new Error(`FFmpeg 退出码 ${code}`);

      data = await ff.readFile(output);
      const blob = new Blob([data], { type: "video/mp4" });
      item.resultFile = new File([blob], baseName(item.name) + ".mp4", {
        type: "video/mp4",
        lastModified: now.getTime()
      });
      item.resultUrl = URL.createObjectURL(blob);

      const usage = readUsage();
      if (!usage.unlocked) {
        usage.used += 1;
        writeUsage(usage);
      }
      renderQuota();
      item.status = "done";
    } catch (error) {
      console.error(item.name, error);
      item.error = error && error.message ? error.message : "转换失败";
      item.status = "failed";
    } finally {
      data = null;
      await ff.deleteFile(input).catch(() => {});
      await ff.deleteFile(output).catch(() => {});
    }
  }

  async function convertAll() {
    if (busy || queue.length === 0) return;
    if (!canConvert()) {
      showAlert("免费次数已用完，可输入兑换码继续。");
      return;
    }
    busy = true;
    showAlert("");
    ui.statusBlock.hidden = true;
    ui.resultBlock.hidden = true;
    ui.dirInput.disabled = true;
    ui.fileInput.disabled = true;
    renderQueue();

    try {
      const ff = await loadFFmpeg();
      const planned = queue.filter((item) => item.status === "waiting").length;
      let step = 0;
      for (let i = 0; i < queue.length; i++) {
        const item = queue[i];
        if (item.status !== "waiting") continue;
        if (!canConvert()) {
          item.status = "skipped";
          item.error = "免费次数不足";
          continue;
        }
        if (item.size > MAX_BYTES) {
          item.status = "skipped";
          item.error = "超过 200 MB";
          continue;
        }
        await convertOne(ff, item, step, planned);
        step += 1;
      }

      const done = queue.filter((item) => item.status === "done").length;
      const failed = queue.filter((item) => item.status === "failed").length;
      const skipped = queue.filter((item) => item.status === "skipped").length;
      activeIndex = 0;
      activeTotal = 0;
      setStatus(`完成 ${done} 个${failed ? `，失败 ${failed} 个` : ""}${skipped ? `，跳过 ${skipped} 个` : ""}`, 100);
      if (done === 0) {
        showAlert("本次没有成功转换的文件，可检查上方失败原因后重试。");
      } else if (!canConvert()) {
        showAlert("免费次数已用完，可输入兑换码继续。");
      }
    } catch (error) {
      console.error(error);
      setStatus("转换中断", 0);
      showAlert(error && error.message ? error.message : "转换失败，请重试。");
    } finally {
      busy = false;
      ui.dirInput.disabled = false;
      ui.fileInput.disabled = false;
      renderQueue();
    }
  }

  function triggerDownload(item) {
    if (!item.resultUrl) return;
    const a = document.createElement("a");
    a.href = item.resultUrl;
    a.download = item.resultFile.name;
    document.body.appendChild(a);
    a.click();
    a.remove();
  }

  function canShareFiles(files) {
    return typeof navigator.share === "function" &&
      typeof navigator.canShare === "function" &&
      navigator.canShare({ files });
  }

  function downloadHint() {
    if (IS_IOS) {
      return "已下载到「文件 → 下载」，打开视频后点共享 →「存储视频」即可进相册；iPhone 上用 Safari 打开本页可直接一键存相册。";
    }
    if (IS_ANDROID) {
      return "已下载到「下载」文件夹，打开一次视频即可在图库 / Google 相册中看到。";
    }
    return "已开始下载 MP4 到本机。";
  }

  // iOS 分享多个视频时「存储视频」常不可用或只保存部分，逐文件分享成功率最高
  async function shareFilesSequentially(files) {
    let shared = 0;
    for (const file of files) {
      try {
        await navigator.share({ files: [file], title: file.name });
        shared += 1;
      } catch (error) {
        if (error.name === "AbortError") return { status: shared ? "partial" : "cancel", shared };
        console.warn("share failed", error);
        return { status: "failed", shared };
      }
    }
    return { status: "ok", shared };
  }

  async function shareOne(item) {
    if (!item.resultFile) return;
    if (canShareFiles([item.resultFile])) {
      try {
        await navigator.share({ files: [item.resultFile], title: item.resultFile.name });
        showAlert(savedHint());
        return;
      } catch (error) {
        if (error.name === "AbortError") return;
        console.warn("share failed", error);
      }
    }
    triggerDownload(item);
    showAlert(downloadHint());
  }

  async function shareAll() {
    const done = queue.filter((item) => item.status === "done");
    if (!done.length) return;
    const files = done.map((item) => item.resultFile);

    if (IS_IOS) {
      if (!canShareFiles([files[0]])) {
        downloadAll();
        showAlert(downloadHint());
        return;
      }
      const { status, shared } = await shareFilesSequentially(files);
      if (status === "ok") {
        showAlert(savedHint());
      } else if (status === "partial") {
        showAlert(`已分享 ${shared} 个；其余请点对应行「存相册」继续，或改用「全部下载」。${savedHint()}`);
      } else if (status === "failed") {
        if (shared) {
          showAlert(`已分享 ${shared} 个；后续需要重新点按才能唤起分享，请点对应行「存相册」。${savedHint()}`);
        } else {
          downloadAll();
          showAlert(downloadHint());
        }
      }
      return;
    }

    if (canShareFiles(files)) {
      try {
        await navigator.share({ files, title: "DV Saver 转换结果" });
        showAlert(savedHint());
        return;
      } catch (error) {
        if (error.name === "AbortError") return;
        console.warn("share failed", error);
      }
    }
    downloadAll();
    showAlert(downloadHint());
  }

  function downloadAll() {
    const done = queue.filter((item) => item.status === "done");
    done.forEach((item, index) => {
      setTimeout(() => triggerDownload(item), index * 300);
    });
    showAlert(downloadHint());
  }

  function simpleHash(str) {
    let h = 2166136261;
    for (let i = 0; i < str.length; i++) {
      h ^= str.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return (h >>> 0).toString(36).toUpperCase();
  }

  function redeemCode() {
    const input = window.prompt("输入早期邀请码：");
    if (!input) return;
    const code = input.trim().toUpperCase();
    if (EARLY_CODE_HASHES.has(simpleHash(code))) {
      const usage = readUsage();
      usage.unlocked = true;
      writeUsage(usage);
      renderQuota();
      renderQueue();
      showAlert("已解锁，可无限次使用。");
    } else {
      showAlert("兑换码无效。");
    }
  }

  ui.pickDirBtn.addEventListener("click", (e) => {
    e.stopPropagation();
    ui.dirInput.click();
  });
  ui.pickFilesBtn.addEventListener("click", (e) => {
    e.stopPropagation();
    ui.fileInput.click();
  });
  ui.dropzone.addEventListener("click", (e) => {
    if (e.target.closest("button")) return;
    ui.fileInput.click();
  });
  ui.dirInput.addEventListener("change", (e) => {
    const files = e.target.files;
    if (!files || files.length === 0) {
      showAlert("当前 iOS 版本无法直接选择文件夹，请点「多选 .MTS」进入 STREAM 目录勾选。");
    } else {
      applyEntries(entriesFromFileList(files));
    }
    e.target.value = "";
  });
  ui.fileInput.addEventListener("change", (e) => {
    if (e.target.files && e.target.files.length) {
      applyEntries(entriesFromFileList(e.target.files));
    }
    e.target.value = "";
  });

  ["dragenter", "dragover"].forEach((ev) =>
    ui.dropzone.addEventListener(ev, (e) => { e.preventDefault(); ui.dropzone.classList.add("dragover"); })
  );
  ["dragleave", "drop"].forEach((ev) =>
    ui.dropzone.addEventListener(ev, (e) => { e.preventDefault(); ui.dropzone.classList.remove("dragover"); })
  );
  ui.dropzone.addEventListener("drop", async (e) => {
    const items = Array.from(e.dataTransfer.items || []);
    const entries = items.map((item) => item.webkitGetAsEntry && item.webkitGetAsEntry()).filter(Boolean);
    if (entries.length) {
      const out = [];
      for (const entry of entries) await readEntry(entry, "", out);
      applyEntries(out);
    } else {
      applyEntries(entriesFromFileList(e.dataTransfer.files));
    }
  });

  function setMode(mode) {
    convertMode = mode === "fast" ? "fast" : "compat";
    const compat = convertMode === "compat";
    ui.modeCompat.classList.toggle("active", compat);
    ui.modeFast.classList.toggle("active", !compat);
    ui.modeCompat.setAttribute("aria-checked", String(compat));
    ui.modeFast.setAttribute("aria-checked", String(!compat));
    ui.modeDesc.textContent = compat
      ? "去隔行重编码，iPhone / Chrome 均可正常播放"
      : "原画直拷，速度最快；隔行素材可能绿屏";
  }

  function setupPlatformUI() {
    if (IS_DESKTOP) {
      ui.shareAllBtn.hidden = true;
      ui.downloadAllBtn.textContent = "下载全部 MP4";
      ui.resultHint.textContent = "桌面端直接下载即可；用 iPhone Safari 打开本页可一键存到「照片」。";
    } else if (IS_IOS) {
      ui.shareAllBtn.textContent = "全部存到「照片」";
      ui.resultHint.textContent = IS_IOS_THIRD_PARTY
        ? "iPhone Chrome 保存受限：优先分享到「存储视频」，失败请切 Safari 或在「文件 → 下载」中存储。"
        : "视频日期已设为今天；iOS 会逐个唤起分享面板，请选「存储视频」，存入后在「照片 → 最近项目」顶部查看。";
    } else {
      ui.shareAllBtn.textContent = "全部存到「相册」";
      ui.resultHint.textContent = "在分享面板中选「图库 / Google 相册」，视频日期已设为今天。";
    }
  }

  ui.modeCompat.addEventListener("click", () => setMode("compat"));
  ui.modeFast.addEventListener("click", () => setMode("fast"));
  ui.clearBtn.addEventListener("click", clearQueue);
  ui.convertBtn.addEventListener("click", convertAll);
  ui.shareAllBtn.addEventListener("click", shareAll);
  ui.downloadAllBtn.addEventListener("click", downloadAll);
  ui.codeBtn.addEventListener("click", redeemCode);

  document.addEventListener("visibilitychange", () => {
    if (busy && document.hidden) showAlert("页面切到后台会暂停转换，请返回并保持页面打开。");
  });

  checkBrowser();
  setupPlatformUI();
  setMode("compat");
  renderQuota();

  if ("serviceWorker" in navigator && location.protocol === "https:") {
    navigator.serviceWorker.register("sw.js").catch(() => {});
  }
})();
