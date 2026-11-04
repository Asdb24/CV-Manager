import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "@cv/ui/reference/index.css";
import Workspace from "@cv/ui/reference/Workspace";

const root = document.getElementById("root");
if (!root) throw new Error("REFERENCE_ROOT_MISSING");
createRoot(root).render(
  <StrictMode>
    <Workspace />
  </StrictMode>,
);
