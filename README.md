# @quipu/ui

独立的 React 19 白板和 Markdown 阅读组件。网站负责选择公开数据、路由、撤销记录和下载。组件不读取本地文件、保存书库或上传访客改动。

## 接入网站

React 19 项目可通过 Git 安装。建议使用 Node 24 和 npm 11，安装时需要 Git 以及运行 prepare 构建脚本的权限。以下命令先解析分支，再把完整提交号写进依赖。保留 package-lock.json。

```sh
repo=https://github.com/draJiang/quipu-ui.git
rev=$(git ls-remote --exit-code "$repo" refs/heads/codex/shared-board | cut -f1)
test -n "$rev" && npm install --save-exact "git+$repo#$rev"
```

```tsx
"use client";

import { useState } from "react";
import { BoardViewer, type BoardScene } from "@quipu/ui";
import "@quipu/ui/styles.css";

export function SharedBoard({ initial }: { initial: BoardScene }) {
  const [scene, setScene] = useState(initial);
  return (
    <div style={{ height: "80dvh" }}>
      <BoardViewer scene={scene} onChange={setScene} />
    </div>
  );
}
```

给容器设置明确的高度。换一块白板时用白板 ID 作为 `SharedBoard` 的 React key，让网站状态和相机一起重置。只浏览时省略 `onChange`。可用 `features={{ move: false }}` 或 `features={{ connect: false }}` 分别关闭移动、连线。卡片内容始终只读。

`onChange(nextScene, edit)` 在移动、复制完成或连线成立时触发。相机、指针、卡片聚焦和取消手势不会写入场景。原输入保持不变。网站将最新的 `nextScene` 序列化即可下载完整 JSON。示例的 `demo/main.tsx` 实现最多 50 步撤销、重做、重置和本地下载。示例刷新后恢复初始内容。

## 导入脚本需要提供的数据

这是组件输入的示例，不要求改变本地文件的保存方式。

```json
{
  "cards": [
    { "id": "a", "kind": "note", "x": 0, "y": 0, "width": 320, "height": 200, "title": "Reading", "content": "A **note** with ==highlighted text==." },
    { "id": "b", "kind": "text", "x": 450, "y": 0, "width": 280, "height": 165, "color": "blue", "content": "A related thought" }
  ],
  "groups": [],
  "edges": [
    { "id": "ab", "source": "a", "sourceSide": "right", "target": "b", "targetSide": "left", "arrow": "target" }
  ]
}
```

- 坐标采用白板世界坐标，数组顺序从后到前。使用唯一、非空且稳定的 ID，坐标和尺寸均应为有限数，宽高为正。分组有位置、尺寸、`name` 与 `nodeIds`。移动或复制单卡时分组框和成员关系保持输入值。
- 支持 `note`、`text`、`highlight`（`quote` 和批注 `content`）、`image`（`image` 和 `alt`）、`custom`（通过 `renderCard` 自定义正文）。颜色接受 `default / blue / green / amber / rose`。边可带标签、颜色和 `target / source / both / none` 箭头。新增连线连接两张不同卡片，禁止相同方向和端点的重复边。
- `DocumentView` 也能单独显示 Markdown。支持 GFM 列表、代码、引用、表格、行内高亮和图片，跳过原始 HTML。`[label](#id)` 调用 `onOpenReference(id)`。图片默认使用给定地址。网站可用 `resolveImage(src)` 映射到允许的资源，返回 undefined 表示不可用。
- 公开前由导入脚本过滤私有内容、路径、附件和链接。网站下载的是组件 JSON，保留额外字段与资源引用，不能把它当作原始 .canvas 文件或完整离线书库。自定义卡片使用可序列化的 `data`，渲染函数由网站另行提供。

类型定义见 `src/types.ts`。可通过 React ref 使用 `fit()`、`focusCard(id)`、`selectCard(id)`、`getViewport()` 和 `zoomBy(factor)`。可选 `theme="dark"`、`onZoomChange` 与 `onFocusCard`。

## 交互

- **平移与框选**：可编辑模式下左键拖空白框选多选（支持 `Shift` 点选），按住 `Space` + 左键、中键或触控板双指滚动平移；触屏单指与只读模式仍左键拖空白平移。支持双指触屏缩放与 `Ctrl / Command + 滚轮` 缩放。
- **卡片编辑与缩放**：拖动卡片调整位置（支持多选同步拖拽与智能对齐吸附，按住 `Shift` 轴锁、`Ctrl / Command` 暂停吸附、`Alt / Option` 拖拽复制）；选中卡片边缘/四角可缩放；双击空白画布、空白右键 **New text card** 或工具栏 **Text** 模式新建透明无边框 `text` 卡片；单击 `text` / `note` 卡片即进入与 Readspace 客户端一致的 BlockNote 块级富文本编辑（支持标题、列表、`Tab` 缩进、可折叠嵌套无序列表、待办、引用、代码块、`---` 分隔线自动续行、`==高亮==`、CJK IME 组合保护与自动增高；`⌘/Ctrl+Enter`、`Esc` 或失焦提交，未修改时不产生撤销记录）。
- **单点悬停连线与选中连线工具栏**：桌面指针悬停卡片或分组边缘中段 `1/3` 区域时仅在 Canvas 叠层显示 1 个最近边圆点，拖拽或点击即可连线；选中连线后两端显示圆形重连手柄，并弹出共享浮层工具栏（5 色切换、编辑标签、循环切换箭头方向、删除），也支持双击连线行内编辑标签；保留窄屏触控 **Connect cards** 按钮与键盘聚焦端口连接兜底。
- **分组与右键菜单**：多选卡片弹出 **Group** 浮层（或 `⌘/Ctrl+G`）创建分组并进入命名；拖动分组标题连带移动内部卡片与嵌套分组，拖拽缩放自动纳管/释放卡片，拖动普通卡片进出分组自动更新成员关系；支持单卡、多选卡、分组及空白画布的 Radix 右键菜单（5 色改色、Group、Duplicate、Delete、Rename、Ungroup、New text card）。
- **键盘快捷键**：`Backspace / Delete` 删除选中连线和卡片，选中分组时仅解散分组（保留卡片）；`Esc` 依次退出菜单/编辑态/创建工具/手势/选区。

## 独立使用绘制、编辑器与共享 Chrome 模块

已有交互控制器的宿主可以按需导入纯 ESM 模块：
- `@quipu/ui/editor` 与 `@quipu/ui/editor.css`：共享 `QuipuCardEditor` 块级卡片编辑器、Markdown 往返转换（`parseMarkdownToBlocks` / `serializeBlocksToMarkdown`）、`quipuEditorSchema` 及宿主无关的 BlockNote 扩展（`highlightStyleSpec`、`editorPlaceholder`、`editorDivider`、`editorIme`、`editorBulletCollapse` 与 `BulletCollapseStore`）。
- `@quipu/ui/engine/camera` / `drag` / `scene-store` / `card-link-zones` / `link-dot` / `overlay-renderer` / `static-renderer`：共享坐标变换、单点悬停与圆形端点手柄绘制、吸附与场景渲染。
- `@quipu/ui/chrome` 与 `@quipu/ui/chrome.css`：共享 `EdgeFloatingToolbar`、`EdgeLabelEditor`、`ColorSwatch`、`BoardContextMenu`、`GroupRenameEditor`、`GroupMenuButton` 与 `MultiSelectionBar`。

`@quipu/ui/document.css` 是含 :root 和 :host 规则的完整文档样式，只适合独立应用或 Shadow DOM。嵌入网页使用 `@quipu/ui/styles.css`，其中的文档、BlockNote 核心与编辑器样式均已限制在 .q-ui 容器内。

## 本地开发

```sh
npm ci
npm test
npm run demo
```

修改源码后运行 `npm run build` 更新 dist。浏览器测试使用 Playwright 的 Chromium，可在本地安装或配置 `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH` 指向系统 Chromium。示例地址附加 `?readonly` 可检查只读界面。`npm run standalone` 生成 `work/Quipu-Board.html`。使用 `npm pack` 可离线分发构建后的组件。MIT 许可证见 LICENSE。
