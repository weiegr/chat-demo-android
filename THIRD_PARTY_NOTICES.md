# Third-Party Notices

This product includes software developed by third parties. The notices below apply to the
corresponding portions of this repository. The web bundle includes this file in `dist/`
and the Android APK includes it in `assets/web/`.

## bilalgursen/liquid-glass

- **Source**: https://github.com/bilalgursen/liquid-glass
- **License**: MIT
- **Copyright**: Copyright (c) 2026 Bilal Abdullah Gürşen

The Android WebView adaptation includes the WebGL2 renderer and spring physics
(`src/components/base/liquidGlassControlRuntime.ts`), backdrop sampling
(`liquidGlassBackdrop.ts`), settings back buttons (`LiquidGlassButton`), search fields
and sidebar entry (`LiquidGlassSearchBar`), thinking and search toggles and session
checkboxes (`LiquidGlassToggleSurface`), the settings switches (`Switch`, adapted from
`controls/Switch.tsx`), the context compression and font scale sliders
(`ContextCompressionSettings` and `FontScaleSettings`, adapted from RangeSlider), and the sliding lens in the three-mode
selector (`src/components/session/useModeGlassLens.ts`, adapted from GlassLens and GlassTabs).
These adaptations and their styles retain the MIT license.

```text
MIT License

Copyright (c) 2026 Bilal Abdullah Gürşen

Permission is hereby granted, free of charge, to any person obtaining a copy of this software
and associated documentation files (the "Software"), to deal in the Software without
restriction, including without limitation the rights to use, copy, modify, merge, publish,
distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the
Software is furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all copies or
substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING
BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND
NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM,
DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.
```

## deepseek-ai/chat-demo

- **Source**: https://github.com/deepseek-ai/chat-demo
- **License**: MIT — see [`LICENSE`](LICENSE), which retains the original copyright notice
- **Copyright**: Copyright (c) 2026 DeepSeek
- **Relationship**: this project is a derivative work (Android WebView shell, mobile UI and
  additional features). Upstream files keep their original MIT terms.
