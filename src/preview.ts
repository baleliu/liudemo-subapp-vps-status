import "./styles.css"
import { mountVpsStatusApp } from "./app"

const root = document.querySelector<HTMLElement>("main")
if (root) {
  mountVpsStatusApp(root, "preview")
}
