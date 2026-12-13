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

export function Brand() {
  return (
    <a href="/" className="brand" aria-label="贴贴板首页">
      <BrandMark />
      <span className="wordmark">TieTie</span>
    </a>
  );
}
