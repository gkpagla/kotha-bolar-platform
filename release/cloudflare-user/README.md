# Cloudflare user role guard

Overlay components/tab-bar.tsx on the current cash-based Cloudflare user source tree.
Authenticated /home/a and descendants require role a. /home/b and descendants require role b.
Redirect mismatched roles to their own home before rendering dashboard children.
Keep the existing current production source tree as the release base.
