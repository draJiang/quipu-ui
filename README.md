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

类型定义见 `src/types.ts`。可通过 React ref 使用 `fit()`、`focusCard(id)` 和 `zoomBy(factor)`。可选 `theme="dark"`、`onZoomChange` 与 `onFocusCard`。

## 交互

- 拖动背景平移。白板获得焦点后，触控板滚动平移，捏合或 Ctrl / Command 加滚轮缩放。也支持双指触屏缩放。
- 拖动未聚焦卡片调整位置。单击卡片进入阅读，允许选择、复制、滚动和点击链接。聚焦时从顶部拖动条移动。Esc 取消手势或退出阅读。
- 从边缘圆点拖到另一张卡片，或点一个圆点再点目标。键盘聚焦卡片按方向键微调，Shift 加速。在源和目标连接点上分别按 Enter 也能连接。
- 窄屏轻触打开阅读视图。点 **Connect cards** 后依次点两张卡片，即可建立连接。

- 拖动时对齐卡片边缘、中心和等间距位置。吸附范围为屏幕上 6 像素。按住 Shift 锁定方向，Ctrl 或 Command 暂停吸附，松开即可恢复。
- 按住 Alt / Option 拖动生成副本。原卡和原连线留在原处。松开才提交新 ID。Esc、失去焦点或触控取消都不会提交修改。
- 拖动卡片或连线靠近边缘时自动平移。可分别通过 features 中的 snap、clone、autoPan 关闭这些功能。关闭 move 也会禁用复制。

## 独立使用绘制模块

已有交互控制器的宿主可以按需导入纯 ESM 模块。例如从 `@quipu/ui/engine/camera` 导入坐标变换，从 `@quipu/ui/engine/drag` 导入 DragResolver，从 `@quipu/ui/engine/scene-store` 导入 BoardSceneStore。拖动中的预览和松手提交使用同一套坐标计算，辅助线由 OverlayRenderer 绘制。宿主负责手势状态、选区、文档 ID 以及最终如何保存。

`@quipu/ui/document.css` 是含 :root 和 :host 规则的完整文档样式，只适合独立应用或 Shadow DOM。嵌入网页使用 `@quipu/ui/styles.css`，其中的文档样式已限制在 .q-ui 容器内。

## 本地开发

```sh
npm ci
npm test
npm run demo
```

修改源码后运行 `npm run build` 更新 dist。浏览器测试使用 Playwright 的 Chromium，可在本地安装或配置 `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH` 指向系统 Chromium。示例地址附加 `?readonly` 可检查只读界面。`npm run standalone` 生成 `work/Quipu-Board.html`。使用 `npm pack` 可离线分发构建后的组件。MIT 许可证见 LICENSE。
