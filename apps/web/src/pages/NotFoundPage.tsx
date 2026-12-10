import { Brand } from "../components/Brand";

export function NotFoundPage({
  unavailable = false,
}: {
  unavailable?: boolean;
}) {
  return (
    <div className="landing">
      <header className="landing-header">
        <Brand />
      </header>
      <main className="landing-card">
        <h1>{unavailable ? "暂时无法打开白板" : "白板不存在或已过期"}</h1>
        <a href="/" className="primary-button create-button">
          返回入口页
        </a>
      </main>
    </div>
  );
}
