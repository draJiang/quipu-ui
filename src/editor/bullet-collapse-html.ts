export function applyCollapsedBulletsToDom(
  root: ParentNode,
  collapsedIds: ReadonlySet<string>,
): boolean {
  let changed = false;
  for (const outer of root.querySelectorAll<HTMLElement>(".bn-block-outer")) {
    const id =
      outer.getAttribute("data-id")?.trim()
      || outer.querySelector<HTMLElement>(":scope > .bn-block[data-id]")?.getAttribute("data-id")?.trim()
      || "";
    const content = outer.querySelector<HTMLElement>(
      ':scope > .bn-block > .bn-block-content[data-content-type="bulletListItem"]',
    );
    const childGroup = outer.querySelector<HTMLElement>(":scope > .bn-block > .bn-block-group");
    const hasChildren = Boolean(childGroup && childGroup.children.length > 0);
    const shouldCollapse = Boolean(id && content && hasChildren && collapsedIds.has(id));
    const wasCollapsed = outer.getAttribute("data-bullet-collapsed") === "true";
    if (shouldCollapse !== wasCollapsed) {
      if (shouldCollapse) {
        outer.setAttribute("data-bullet-collapsed", "true");
      } else {
        outer.removeAttribute("data-bullet-collapsed");
      }
      changed = true;
    }
  }
  return changed;
}

export function applyCollapsedBulletsToHtml(
  html: string,
  collapsedIds: ReadonlySet<string>,
): string {
  if (collapsedIds.size === 0 || !html.includes("bulletListItem") || typeof DOMParser === "undefined") {
    return html;
  }
  try {
    const parser = new DOMParser();
    const parsed = parser.parseFromString(`<div>${html}</div>`, "text/html");
    const wrapper = parsed.body.firstElementChild;
    if (!wrapper) return html;
    return applyCollapsedBulletsToDom(wrapper, collapsedIds) ? wrapper.innerHTML : html;
  } catch {
    return html;
  }
}
