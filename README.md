# Antigravity 思考块汉化 & 双号额度看板补丁

给 Google Antigravity 桌面客户端打入两个本地增强补丁（**两项功能已整合在同一个 `patch.js` 中**）：

1. **思考块本地模型翻译**：自动识别展开的英文思考摘要（`已思考 Xs` / `Thought for Xs`），通过本机 Ollama（默认 `qwen3.5:4b`，`think: false`）实时译为简体中文并隐藏英文原文，不消耗云端 API 额度。
2. **双号额度看板 & 一键切号**：在输入框底部工具栏嵌入 `🐱 双号` 按钮，直连本机 `language_server` 的 `RetrieveUserQuotaSummary` 接口展示 `Gemini / Claude/GPT` 的周限与 5H 限额及具体重置时间（`月/日 HH:MM`），非当前账号自动读取本地快照并支持一键重启切号（带节点核对提示）。

## 依赖

- Node.js 18+
- 本机运行 Ollama（默认 `http://127.0.0.1:11434`）并拉取 `qwen3.5:4b`

## 使用方法

1. 复制 `accounts.example.json` 为 `accounts.json`，填入自己的 Antigravity 路径、账号邮箱、标签与独立数据目录（`accounts.json` 已加入 `.gitignore`，不会提交到 Git）。
2. 生成补丁包（每次客户端更新后重跑一遍即可）：
   ```powershell
   node patch.js
   ```
3. 关闭客户端并应用补丁（自动备份原版 `app.asar.bak` 并重启）：
   ```powershell
   .\apply.bat
   ```
4. 如需还原原版，运行：
   ```powershell
   .\restore.bat
   ```

## License

[MIT](LICENSE)
