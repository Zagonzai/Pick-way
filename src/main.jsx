import ReactDOM from "react-dom/client";
import App from "./App";

// No StrictMode: the battle engine relies on interval timers inside effects,
// and StrictMode's dev-only double-invoking causes phantom double ticks.
ReactDOM.createRoot(document.getElementById("root")).render(<App />);
