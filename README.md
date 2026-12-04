# dsh-vector-memory

向量记忆插件，为 DeepSeek Harness 角色提供长期语义记忆。

## 依赖
- DSH >= 0.2.0
- 本地 embedding 服务（如 qwen3-embedding-0.6b @ http://127.0.0.1:9080/v1/embeddings）

## 安装
DSH 设置 → 插件 → 添加插件 → 选择本目录。

## 配置
在设置页的“向量记忆”卡片里配置：
- Embedding 接口地址与模型名
- 记忆数据目录
- 按角色或按工作区分配
- 检索条数、相似度阈值等

## 数据
记忆以 JSONL 文件落盘于配置的数据目录，每个角色或工作区一份文件。支持导出/导入做跨设备迁移。
