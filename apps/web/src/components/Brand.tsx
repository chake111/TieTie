export function BrandMark() {
  return (
    <img
      src="/assets/tietie.svg"
      className="brand-mark"
      alt=""
      width="48"
      height="36"
    />
  );
}

export function Brand({ returnHome = false }: { returnHome?: boolean }) {
  return (
    <a
      href="/"
      className="brand"
      aria-label={returnHome ? "返回入口页" : "贴贴板首页"}
    >
      <BrandMark />
      <span className="wordmark">TieTie</span>
    </a>
  );
}
