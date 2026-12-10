export function Brand({ returnHome = false }: { returnHome?: boolean }) {
  return (
    <a
      href="/"
      className="brand"
      aria-label={returnHome ? "返回入口页" : "贴贴板首页"}
    >
      {returnHome && <span aria-hidden="true">‹</span>}
      <span className="brand-mark" aria-hidden="true" />
      <span>贴贴板</span>
    </a>
  );
}
