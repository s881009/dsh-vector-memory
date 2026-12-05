# dsh-vector-memory · 向量记忆 / Vector Memory

## 功能 / Features

给角色或工作区建立长期语义记忆。每轮对话自动嵌入、检索相关片段并注入系统提示词，让角色记得之前聊过什么。

Build long-term semantic memory per role or workspace. Each turn automatically embeds, retrieves relevant snippets, and injects them into the system prompt, so roles remember what you've talked about.

## 使用 / Usage

1. 在设置页填写 Embedding 接口地址（默认 `http://127.0.0.1:9080/v1/embeddings`）。  
   Fill in the Embedding endpoint URL on the Settings page (default `http://127.0.0.1:9080/v1/embeddings`).
2. 选择记忆按“角色”还是“按工作区”区分；按角色时，每个角色各自有一份记忆文件。  
   Choose whether memory is scoped by **role** or **workspace**; with role scoping, each role gets its own memory file.
3. 保存后，对话自动检索并注入提示词，相关度低于阈值的片段不注入。  
   After saving, conversations are automatically retrieved and injected into the system prompt; snippets below the threshold are not injected.
4. 记忆状态页可查看每条记忆的条数、字节大小、最后同步时间。  
   The Memory Status page shows item count, byte size, and last sync time per scope.
5. 支持导出/导入全部记忆，用于在不同机器间迁移。  
   Supports export/import of all memories for cross-machine migration.

## 优势 / Advantages

| 中文 | English |
|------|---------|
| **轻量私有**：插件本身不到 20KB，无需安装 SQLite、云端 LLM 辅助或任何重型依赖。 | **Lightweight & Private**: Plugin is under 20KB, no SQLite, cloud LLM assistant, or heavy dependencies required. |
| **角色/工作区隔离**：瑶光、琳琅等各角色记忆互不干扰，或按工作区共享一份记忆。 | **Role / Workspace Isolation**: Each role (e.g., assistant A, assistant B) keeps its own memory, or share one memory per workspace. |
| **完全本地**：数据只在你的机器上，无云端上传，无外部上传，隐私完全掌握。 | **Fully Local**: Data stays on your machine only, no cloud upload, privacy fully under your control. |
| **JSONL 迁移友好**：记忆以标准 JSONL 文件落盘，直接拷贝文件或用导出/导入功能一键迁移。 | **JSONL Migration Friendly**: Memories stored as standard JSONL files; copy files directly or use export/import for one-click migration. |
| **零前置依赖**：不需要重新训练模型、不需要配置数据库，填接口地址即可使用。 | **Zero Prerequisites**: No model retraining, no database setup; just fill in the endpoint URL. |
| **DSH 原生**：直接走 DSH bundle 安装，无需额外构建，设置页即可配置。 | **DSH Native**: Install via DSH bundle, no extra build, configure from Settings page. |

## 限制 / Limitations

- 需要本地运行 embedding 服务（如 qwen3-embedding-0.6b @ 127.0.0.1:9080）。  
  Requires a local embedding service (e.g., qwen3-embedding-0.6b @ 127.0.0.1:9080).
- 本插件不自行部署本地模型（未来规划中评估）。  
  This plugin does not deploy local models itself (under evaluation for future releases).
- 记忆以 JSONL 文件落盘，跨设备迁移需手动拷贝数据目录或使用导出/导入功能。  
  Memories stored as JSONL files; cross-device migration requires manual data directory copy or export/import.

## 安装 / Installation

在 DSH 的“插件”页点击“添加插件”，选择本插件所在目录即可。无需额外构建。

On the DSH "Plugins" page, click "Add Plugin" and select this plugin directory. No extra build required.
