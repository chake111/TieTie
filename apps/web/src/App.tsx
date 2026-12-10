import { isRoomId } from "@tietie/shared";
import { HomePage } from "./pages/HomePage";
import { NotFoundPage } from "./pages/NotFoundPage";
import { RoomPage } from "./pages/RoomPage";

export function App() {
  const path = window.location.pathname;
  if (path === "/") return <HomePage />;
  const roomId = /^\/r\/([^/]+)\/?$/.exec(path)?.[1];
  return isRoomId(roomId) ? <RoomPage roomId={roomId} /> : <NotFoundPage />;
}
