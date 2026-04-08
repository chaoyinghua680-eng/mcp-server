# DataScript 功能测试手册

> 本文档描述如何从零启动项目，并验证 DataScript（自定义脚本 → 独立 MCP 工具）的完整链路。

---

## 一、环境准备（只做一次）

### 1.1 安装依赖

```bash
cd /Users/jjchao/project/mcp-chrome
pnpm install
```

### 1.2 构建所有子包

```bash
pnpm build
```

构建顺序为：`shared` → `native-server` → `chrome-extension`，最终产物：

- `packages/shared/dist/`
- `app/native-server/dist/`
- `app/chrome-extension/.output/chrome-mv3/`

---

## 二、启动流程（每次测试都需要）

需要同时保持 **三个东西运行**：Native Server 注册、Chrome 扩展加载、MCP 客户端连接。

### 步骤 1：注册 Native Messaging Host

> 让 Chrome 知道去哪里找 native server 可执行文件。只要构建产物路径没变就不用重复执行。

```bash
cd /Users/jjchao/project/mcp-chrome/app/native-server
node dist/scripts/register-dev.js
```

成功后会提示类似：

```
✅ Registered native host at: ~/Library/Application Support/Google/Chrome/NativeMessagingHosts/com.chromemcp.nativehost.json
```

**验证注册是否成功：**

```bash
cat ~/Library/Application\ Support/Google/Chrome/NativeMessagingHosts/com.chromemcp.nativehost.json
```

应该看到包含 `path` 字段指向本地 `dist/cli.js` 的 JSON。

---

### 步骤 2：加载 Chrome 扩展

1. 打开 Chrome，地址栏输入：`chrome://extensions/`
2. 右上角开启 **开发者模式**
3. 点击 **加载已解压的扩展程序**
4. 选择目录：`/Users/jjchao/project/mcp-chrome/app/chrome-extension/.output/chrome-mv3/`
5. 扩展加载后，记录扩展 ID（页面上显示，格式如 `hbdgbgagpkpjffpklnamcljpakneikee`）

> ⚠️ 如果扩展 ID 与 `app/native-server/src/scripts/constant.ts` 中的 `EXTENSION_ID` 不一致，Native Messaging 会被 Chrome 拒绝。解决方式：在 `app/chrome-extension/.env` 中配置 `CHROME_EXTENSION_KEY` 来固定扩展 ID（参考 `.env.example`）。

---

### 步骤 3：启动 Native Server（连接扩展）

点击 Chrome 右上角的扩展图标（Chrome MCP Server），在弹出的 popup 中点击 **Connect** / **启动服务** 按钮。

此时扩展会通过 Native Messaging 拉起本地 `dist/cli.js` 进程，并在 `127.0.0.1:12306` 上启动 MCP HTTP 服务。

**验证服务是否启动：**

```bash
curl http://127.0.0.1:12306/health
```

应返回 `{"status":"ok"}` 或类似内容。若无响应，检查 popup 中的状态指示灯是否变绿。

---

### 步骤 4：配置 MCP 客户端

在你的 MCP 客户端（Cursor / Claude Desktop 等）中添加如下配置：

**Cursor（推荐，Streamable HTTP）：**

编辑 `~/.cursor/mcp.json`（或 Cursor 的 MCP 配置文件）：

```json
{
  "mcpServers": {
    "chrome-mcp-server": {
      "type": "streamableHttp",
      "url": "http://127.0.0.1:12306/mcp"
    }
  }
}
```

**Claude Desktop（STDIO 模式）：**

编辑 `~/Library/Application Support/Claude/claude_desktop_config.json`：

```json
{
  "mcpServers": {
    "chrome-mcp-server": {
      "command": "node",
      "args": ["/Users/jjchao/project/mcp-chrome/app/native-server/dist/mcp/mcp-server-stdio.js"]
    }
  }
}
```

配置后**重启 MCP 客户端**使其生效。

---

## 三、DataScript 功能验证

以下测试用例按顺序执行，每一步都依赖上一步的结果。

---

### 测试用例 1：确认基础工具列表正常

**在 MCP 客户端中询问：**

```
列出所有可用的 MCP 工具
```

**预期结果：**

- 工具列表中包含 `datascript_manage`
- 工具列表中包含约 20+ 个 `chrome_*` 开头的浏览器工具
- 此时还没有自定义的 DataScript 工具（列表中不会有业务相关工具名）

---

### 测试用例 2：创建第一个 DataScript（最简单的测试脚本）

**在 MCP 客户端中执行：**

```
使用 datascript_manage 工具，action 为 create，创建一个 DataScript，参数如下：
- name: get_page_title
- description: 获取当前页面的标题和 URL
- matches: ["*://*/*"]
- script: return { title: document.title, url: location.href };
```

**预期结果：**

```json
{
  "ok": true,
  "message": "DataScript \"get_page_title\" created successfully...",
  "datascript": {
    "id": "ds_xxxxxxxx",
    "name": "get_page_title",
    "enabled": true
  }
}
```

---

### 测试用例 3：验证新工具已出现在工具列表中

**在 MCP 客户端中询问：**

```
重新列出所有可用的 MCP 工具
```

**预期结果：**

- 工具列表中出现了 `get_page_title` 这个新工具
- 如果客户端支持 `notifications/tools/list_changed`（如 Cursor），工具列表会自动更新，无需重启客户端
- 如果客户端不支持自动刷新（如某些旧版 Claude Desktop），需要重启客户端后再查看

---

### 测试用例 4：调用 DataScript 工具

> 确保 Chrome 中至少有一个已打开的网页（任意页面均可）。

**在 MCP 客户端中执行：**

```
调用 get_page_title 工具
```

**预期结果：**

```json
{
  "title": "当前页面的标题",
  "url": "https://当前页面的URL"
}
```

---

### 测试用例 5：带参数的 DataScript（核心场景）

**在 MCP 客户端中执行：**

```
使用 datascript_manage 工具，action 为 create，创建一个 DataScript，参数如下：
- name: search_on_page
- description: 在当前页面中搜索指定关键词，返回匹配的文本片段数量和前 5 条匹配内容
- matches: ["*://*/*"]
- inputSchema: { "properties": { "keyword": { "type": "string", "description": "要搜索的关键词" } }, "required": ["keyword"] }
- script 内容如下：
  const keyword = args.keyword;
  if (!keyword) return { error: 'keyword is required' };
  const text = document.body.innerText;
  const regex = new RegExp(keyword, 'gi');
  const matches = text.match(regex) || [];
  const lines = text.split('\n').filter(l => l.toLowerCase().includes(keyword.toLowerCase()));
  return {
    keyword,
    matchCount: matches.length,
    sampleLines: lines.slice(0, 5)
  };
```

**然后调用它：**

```
调用 search_on_page 工具，keyword 参数为 "the"
```

**预期结果：** 返回当前页面中 "the" 出现的次数和前 5 条包含该词的文本行。

---

### 测试用例 6：登录态数据采集（真实业务场景）

> 此测试需要在 Chrome 中已登录目标网站。

**在 MCP 客户端中执行：**

```
使用 datascript_manage 工具，action 为 create，创建一个 DataScript，参数如下：
- name: get_github_user_info
- description: 获取当前登录的 GitHub 用户信息
- matches: ["*://*.github.com/*"]
- script 内容如下：
  const res = await fetchInBrowser('https://api.github.com/user', {
    headers: { 'Accept': 'application/json' }
  });
  if (!res.ok) return { error: `HTTP ${res.status}`, message: '未登录或请求失败' };
  const data = await res.json();
  return {
    login: data.login,
    name: data.name,
    email: data.email,
    public_repos: data.public_repos,
    followers: data.followers
  };
```

**操作步骤：**

1. 在 Chrome 中打开 `https://github.com` 并确保已登录
2. 在 MCP 客户端中调用 `get_github_user_info` 工具

**预期结果：** 返回当前登录用户的 GitHub 个人信息（无需额外认证，直接复用浏览器 Cookie）。

---

### 测试用例 7：管理操作验证

**列出所有 DataScript：**

```
使用 datascript_manage 工具，action 为 list
```

**禁用一个脚本：**

```
使用 datascript_manage 工具，action 为 update，args 为 { "id": "上一步返回的id", "enabled": false }
```

禁用后再次调用该工具，应返回错误：`DataScript "xxx" is disabled`。

**删除一个脚本：**

```
使用 datascript_manage 工具，action 为 delete，args 为 { "id": "目标id" }
```

删除后工具列表中该工具消失。

**测试运行（不通过 MCP 工具调用，直接测试执行）：**

```
使用 datascript_manage 工具，action 为 test，args 为 { "id": "目标id", "testArgs": {} }
```

---

## 四、异常场景验证

### 4.1 目标网站未打开时

创建一个 matches 为 `["*://*.example-not-open.com/*"]` 的脚本并调用，应返回：

```
No matching tab open and cannot derive URL from patterns...
```

或者自动打开一个 Tab 后执行（取决于能否从 pattern 推导出有效 URL）。

### 4.2 脚本命名不合法

尝试创建名称为 `My Script` 或 `获取数据` 的脚本，应返回：

```
Name must be lowercase, start with a letter, and contain only letters/numbers/underscores
```

### 4.3 重名脚本

再次创建同名脚本，应返回：

```
A DataScript with name "xxx" already exists
```

---

## 五、开发模式（修改代码后测试）

如果你修改了代码，需要重新构建：

```bash
# 只重建 shared + native-server（修改了这两个）
pnpm build:shared && pnpm build:native

# 只重建 extension（修改了扩展代码）
pnpm build:extension

# 全部重建
pnpm build
```

重建后：

1. **native-server**：Chrome 扩展 popup 中点击 Disconnect → Connect，让扩展重新拉起新的进程
2. **chrome-extension**：在 `chrome://extensions/` 页面点击扩展卡片上的刷新按钮 🔄

---

## 六、排障速查

| 现象                              | 原因                               | 解决                                                                           |
| --------------------------------- | ---------------------------------- | ------------------------------------------------------------------------------ |
| `curl :12306/health` 无响应       | Native Server 未启动               | 点击扩展 popup 的 Connect 按钮                                                 |
| 工具列表没有 `datascript_manage`  | 扩展未加载或 ID 不匹配             | 检查扩展是否正确加载，确认 extension ID                                        |
| 创建脚本后工具列表未更新          | 客户端不支持自动刷新               | 重启 MCP 客户端                                                                |
| 调用脚本报 `not found`            | 工具名和脚本名不一致，或脚本被禁用 | 用 `datascript_manage list` 确认脚本状态                                       |
| 调用脚本报 `CDP execution failed` | 该 Tab 被其他调试工具占用          | 关闭 DevTools 或其他 CDP 工具后重试，executor 会自动 fallback 到 scripting API |
| Native Messaging 连接失败         | register 未执行或路径变了          | 重新执行 `node dist/scripts/register-dev.js`                                   |
