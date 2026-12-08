# Browser verification

- Follow [the Chrome verification guide](docs/CHROME_DEVTOOLS_MCP.md) for live tests. Use the dedicated Google Chrome profile `Chrome-MCP-Mouse-Gestures` on loopback port `9223`.
- Verify the executable and profile before reusing the connection. The launcher checks these and reuses the existing instance when it matches. Keep everyday browser sessions outside this workflow.
- Build with Plasmo and load `build/chrome-mv3-prod`. After rebuilding, reload the extension and the test page. Use the local fixture for routine gesture verification.
