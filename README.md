# Snowfall

[Try the live demo](https://darel13712.github.io/snowfall/) · [Get snowfall.js](https://darel13712.github.io/snowfall/snowfall.js)

A dependency-free snow effect for the browser. Flakes follow the pointer, collect on marked elements and the bottom of the page, and scatter when brushed. On a touch screen, swipe sideways to brush the snow or press and hold to move in any direction.

## Add snowfall to a page

Put [snowfall.js](./snowfall.js) beside your HTML file. Mark the elements that should collect snow with `data-snow` and initialize the effect at the end of the page body.

```html
<div data-snow>Snow collects here</div>
<script src="./snowfall.js"></script>
<script>
  const snow = createSnowfall({ whirl: 0.15, speed: 60 })
</script>
```

## Tune the effect

- `snow.setIntensity(0.35)` sets intensity to 35%, where side wind starts and the automatic snow amount reaches 50%.
- `snow.setAmount(30)` overrides the snow amount until the next intensity change. The manual range is 0–100%.
- `snow.setSpeed(60)` sets fall speed independently. The range is 10–200%, with 100% matching the original calm speed.
- `snow.setColor('#ecf4ff')` gives the flakes a light color for dark backgrounds.
- `snow.pause()`, `snow.resume()` and `snow.destroy()` control the animation.

The demo starts automatically. When you embed the library on your own page, it respects the browser’s reduced-motion preference by default. Pass `paused: false` to start immediately, or call `snow.resume()` after a user action.

## Run locally

Open [index.html](./index.html) directly. The page embeds the same code as [snowfall.js](./snowfall.js), so it runs offline without a second script request. When JavaScript is disabled, the page shows a CSS snowfall preview. The interactive version needs JavaScript.
