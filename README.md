# dsh-vector-memory

向量记忆插件，为 DeepSeek Harness 角色或工作区提供长期语义记忆。

## 依赖
- DSH >= 0.2.0
- 本地 embedding 服务（如 qwen3-embedding-0.6b @ http://127.0.0.1:9080/v1/embeddings）

## 安装
DSH 设置 → 插件 → 添加插件 → 选择本目录或 `dsh-vector-memory-x.x.x.tgz`。

## 配置
在设置页的“向量记忆”卡片里配置：
- Embedding 接口地址与模型名
- 记忆数据目录
- 按角色（每个角色各自一份记忆）或按工作区（同一工作区共享一份）分配
- 检索条数、相似度阈值、单条截断字符数、最大条数

## 数据
记忆以 JSONL 文件落盘于配置的数据目录，每个角色或工作区一份文件。支持导出/导入做跨设备迁移。

## 核心特性
- **语义检索**：基于向量相似度，支持模糊语义回溯（如“我想起上次聊过类似的话”）
- **Scope 隔离**：按角色或按工作区分离记忆，互不干扰
- **可迁移**：标准 JSONL 格式，导出即可带走，导入即用
- **服务探测**：设置页实时显示配置端点、Ollama、llama.cpp 运行状态
- **用户反馈**：内置反馈通道，直连GitHub issue页面

## 适用场景
- 多角色协作时的长期记忆隔离
- 跨机器迁移角色/工作区的语义记忆
- 需要“按意思找”而非“按关键词找”的对话检索

---

**dsh-vector-memory** — Long-term semantic memory plugin for DeepSeek Harness. Retrieves conversation history via local embedding endpoint and injects it into the system prompt. Scoped by role or workspace, with JSONL export/import for cross-machine migration.
