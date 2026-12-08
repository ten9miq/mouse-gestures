import { createServer } from "node:http"

const port = Number(process.argv[2] ?? 4173)
const host = "127.0.0.1"

const html = (embedded) => `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <title>${embedded ? "Gesture test frame" : "Mouse Gestures Chrome fixture"}</title>
  <style>
    body { font: 1rem system-ui; padding: 1rem; }
    main { min-height: ${embedded ? 0 : "240vh"}; }
    .targets { display: flex; gap: 1rem; }
    #gesture-area, iframe { box-sizing: border-box; width: 50%; height: 18rem; border: 1px solid #999; }
    #gesture-area { padding: 1rem; }
    #frame-area { min-height: 12rem; }
  </style>
</head>
<body>
  <main>
    ${
      embedded
        ? `<div id="frame-area">Try a downward right-button gesture inside this frame.</div>`
        : `
      <h1>Mouse Gestures Chrome fixture</h1>
      <p><button id="click-target" type="button">Click normally</button> <output id="click-count">0</output></p>
      <div class="targets">
        <div id="gesture-area">Try a downward right-button gesture on this page.</div>
        <iframe src="/frame" title="Gesture test frame"></iframe>
      </div>
      <script>
        const count = document.getElementById("click-count")
        document.getElementById("click-target").addEventListener("click", () => {
          count.value = String(Number(count.value) + 1)
        })
      </script>`
    }
  </main>
</body>
</html>`

const server = createServer((request, response) => {
  const pathname = new URL(request.url, `http://${host}`).pathname
  if (request.method !== "GET" || !["/", "/frame"].includes(pathname)) {
    response.writeHead(404).end()
    return
  }
  response.writeHead(200, { "Content-Type": "text/html; charset=utf-8" })
  response.end(html(pathname === "/frame"))
})

server.listen(port, host, () => {
  console.log(`Chrome fixture: http://${host}:${server.address().port}/`)
})
