/**
 * Frontend bootstrap.
 *
 * The imported shell pulls in Ketcher's global styles and fonts, so they are in
 * place before the first paint. Logging is installed before the React root so
 * every console call and startup error is captured, and the render last mounts
 * the application.
 */

import ReactDOM from "react-dom/client";
import App from "./app/App";
import { initLogging } from "./services/logging";

// Install before rendering so every console call and startup error is logged.
initLogging();

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(<App />);
