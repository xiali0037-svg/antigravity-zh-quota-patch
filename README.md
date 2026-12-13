# Antigravity 思考块汉化 & 双号额度看板补丁

给 Google Antigravity 桌面客户端打入两个本地增强补丁（均整合在 `patch.js` 中，可按需独立开关）：

1. **思考块本地模型翻译**：自动识别展开的英文思考摘要（`已思考 Xs` / `Thought for Xs`），通过本机或局域网模型接口实时译为简体中文并隐藏英文原文，不消耗云端 API 额度（支持关闭）。
2. **双号额度看板 & 一键切号**：在输入框底部工具栏嵌入 `🐱 双号` 按钮，直连本机 `language_server` 的 `RetrieveUserQuotaSummary` 接口展示 `Gemini / Claude/GPT` 的周限与 5H 限额及具体重置时间（`月/日 HH:MM`），非当前账号自动读取本地快照并支持一键重启切号（带节点核对提示）。

## 依赖

- Node.js 18+
- **可选（开启思考块翻译时）**：任意本地模型服务，支持：
  - **Ollama**（默认 `http://127.0.0.1:11434/api/generate`，推荐 `qwen3.5:4b` 或 `qwen2.5:7b`）
  - **OpenAI 兼容接口**（如 LM Studio / vLLM，填写 `http://127.0.0.1:1234/v1/chat/completions` 即可）

## 使用方法

1. 复制 `accounts.example.json` 为 `accounts.json`，填入自己的 Antigravity 路径、模型配置与账号信息（`accounts.json` 已加入 `.gitignore`，不会提交到 Git）：
   - 如只需双号额度看板、不需要本地翻译，把 `"enableThoughtTranslate"` 设为 `false` 即可。
   - 如使用其他本地模型，修改 `"apiUrl"` 与 `"model"` 即可（`patch.js` 打包时会自动检测本机 Ollama 模型是否就绪）。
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
