# Deploying the web app (PWA)

Dura Format is a static site: `npm run build` writes everything to `dist/`. Any web server can host it, but
installing it as an app and using it offline need **HTTPS**. This guide uses nginx on your server, with
a Cloudflare Tunnel in front for HTTPS.

```
browser --HTTPS--> Cloudflare --tunnel--> cloudflared (your server) --HTTP--> nginx 127.0.0.1:8080
```

## 1. Build

On your computer or on the server (Node 22 or newer):

```sh
npm ci
npm run build
```

## 2. Copy the files to the server

Copy the new files first and `index.html` / `sw.js` last. Then a visitor never gets a page that points
at files that are not there yet.

```sh
rsync -a --exclude index.html --exclude sw.js dist/ user@server:/var/www/dura-format/
rsync -a dist/index.html dist/sw.js user@server:/var/www/dura-format/
# Optional, now and then: remove files from old builds.
rsync -a --delete dist/ user@server:/var/www/dura-format/
```

Old files can be removed safely. Installed apps keep their own offline copy until the user restarts
into the new version.

## 3. nginx

Two files. Put the security headers in a separate file because of how nginx inherits headers: an
`add_header` inside a `location` drops every `add_header` from the `server` block. Each `location` below
therefore includes the file again.

`/etc/nginx/snippets/dura-format-headers.conf`. These are the same headers the e2e tests run under
(`scripts/pwa/headers.mjs`), so change both together:

```nginx
add_header Content-Security-Policy "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self' blob:; style-src 'self' 'unsafe-inline'; img-src 'self' blob: data:; font-src 'self' data:; connect-src 'self' blob: data:; frame-src 'self' blob:; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'" always;
add_header X-Content-Type-Options "nosniff" always;
add_header Referrer-Policy "no-referrer" always;
add_header Permissions-Policy "camera=(), microphone=(), geolocation=()" always;
```

`/etc/nginx/sites-available/dura-format` (link it into `sites-enabled`):

```nginx
server {
    # Only the tunnel talks to nginx, so it listens on this machine only.
    listen 127.0.0.1:8080;
    server_name _;
    root /var/www/dura-format;
    index index.html;

    gzip on;
    gzip_types text/css application/javascript application/json application/manifest+json
               application/wasm image/svg+xml;

    # Built files have a content hash in their name and never change: cache them for a year.
    location /assets/ {
        include snippets/dura-format-headers.conf;
        add_header Cache-Control "public, max-age=31536000, immutable" always;
        try_files $uri =404;
    }

    # Types nginx may not know; a wrong type stops pdf.js (wasm, worker) or the install prompt.
    # nginx tries regex locations in order, so these must come before the pdfjs one below.
    location ~ \.mjs$ {
        types { } default_type application/javascript;
        include snippets/dura-format-headers.conf;
        add_header Cache-Control "public, max-age=31536000, immutable" always;
        try_files $uri =404;
    }
    location ~ \.wasm$ {
        types { } default_type application/wasm;
        include snippets/dura-format-headers.conf;
        add_header Cache-Control "public, max-age=86400" always;
        try_files $uri =404;
    }
    # pdf.js data (fonts, CMaps, decoders) and icons: no hash in the name, so cache for a day only.
    location ~ ^/(pdfjs|icons)/ {
        include snippets/dura-format-headers.conf;
        add_header Cache-Control "public, max-age=86400" always;
        try_files $uri =404;
    }

    location = /manifest.webmanifest {
        types { } default_type application/manifest+json;
        include snippets/dura-format-headers.conf;
        add_header Cache-Control "no-cache" always;
    }

    # The service worker and the page must always be checked for a new version.
    location = /sw.js {
        include snippets/dura-format-headers.conf;
        add_header Cache-Control "no-cache" always;
    }
    location / {
        include snippets/dura-format-headers.conf;
        add_header Cache-Control "no-cache" always;
        try_files $uri $uri/ /index.html;
    }
}
```

Check and reload: `sudo nginx -t && sudo systemctl reload nginx`.

To serve the app under a sub-path (for example `https://example.com/pdf/`) instead of its own host name,
use `location /pdf/` with `alias`. The build already uses relative paths, so it needs no change.

## 4. Cloudflare Tunnel (HTTPS)

On the server, with `cloudflared` installed and the domain on Cloudflare:

```sh
cloudflared tunnel login
cloudflared tunnel create dura-format
cloudflared tunnel route dns dura-format pdf.example.com
```

`~/.cloudflared/config.yml`:

```yaml
tunnel: dura-format
credentials-file: /home/USER/.cloudflared/<tunnel-id>.json
ingress:
  - hostname: pdf.example.com
    service: http://127.0.0.1:8080
  - service: http_status:404
```

Run it as a service: `sudo cloudflared service install`, then `sudo systemctl enable --now cloudflared`.
Tunnels can also be set up in the Cloudflare Zero Trust dashboard. Cloudflare changes these screens and
commands from time to time, so check their current documentation if a step differs.

In the Cloudflare dashboard for this host name, turn **off**:

- **Rocket Loader** and **Email Address Obfuscation**. Both insert scripts into the page, which the
  security policy blocks.
- Any cache rule that caches `index.html` or `sw.js` longer than the server says. Otherwise users would
  not see updates.

## 5. Check it

- Open `https://pdf.example.com` in Chrome or Edge. The install icon appears at the right of the address
  bar.
- DevTools > Application > Manifest shows no errors. Service workers shows `sw.js` as activated.
- Install the app and open a PDF in it. Then turn the network off (DevTools > Network > Offline) and
  reload: the app still opens and still works.
- Windows: right-click a PDF > Open with > Dura Format. The first time, the browser asks whether the app
  may open the file.

## Updates

Deploy as in step 2. Open apps notice the new version on their next start, or within a few hours.
They then show "A new version of Dura Format is ready" with a **Restart** button. If the open PDF has
unsaved changes, Restart asks first.
