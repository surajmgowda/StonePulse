# StonePulse — Multi-Crusher & M-Sand ERP PWA

Your Supabase database (`Naagamale Crusher ERP`, Mumbai `ap-south-1`) and Realtime tables are already provisioned and pre-configured in `config.js`.

## 2-Step Live Deployment on GitHub Pages
1. Upload all files in this folder (`index.html`, `config.js`, `manifest.webmanifest`, `sw.js`, `icon-192.png`, `icon-512.png`, `robots.txt`) directly to the **root** of your GitHub repository.
2. Open **Settings → Pages → Build and deployment**, choose **Deploy from a branch** → `main` → `/ (root)`, and click **Save**.

Open your live `https://<username>.github.io/<repo>/` URL on any phone or PC and tap **Install App**—all crusher tenants, Owner-created staff logins, weighbridge tickets, GST invoices, and fuel logs sync live automatically.

## Default Logins
- **Isolated Super Admin (Provisioning Only)**: `SUPER-01` / PIN `777777`
- **Default Crusher Code**: `NAAGAMALE`
  - **Owner**: `OWN-01` / PIN `999999`
  - **Plant Manager**: `MGR-02` / PIN `888888`
  - **Weighbridge Operator**: `OP-03` / PIN `123456`
