import { PluginController } from "../PluginController";
import "./_overrides.less";
import "./custom-overrides.less";
import { getHSVfromRGB, parseCSSHex } from "#plugins/GLesmos/colorParsing.ts";

interface Config {
  primaryColor: string;
  doFavicon: boolean;
}

const DEFAULT_COLOR = "#2f72dc";

const colorMapping = {
  "--dsm-primary-dark-5": 0.5,
  "--dsm-primary-dark-4": 0.725,
  "--dsm-primary-dark-3": 0.765,
  "--dsm-primary-dark-2": 0.855,
  "--dsm-primary-dark-1": 0.877,
  "--dsm-primary-color": 1,
  "--dsm-primary-light-1": 1.11,
};

const configList = [
  {
    key: "primaryColor",
    type: "string",
    variant: "color",
    default: DEFAULT_COLOR,
  },
  {
    key: "doFavicon",
    type: "boolean",
    default: true,
  },
] as const;

// eslint-disable-next-line @typescript-eslint/non-nullable-type-assertion-style
const faviconLink = document.querySelector(
  "link[rel~='icon'][type]"
) as HTMLLinkElement;
const originalHref = faviconLink.href;

export default class SetPrimaryColor extends PluginController<Config> {
  static id = "set-primary-color" as const;
  static enabledByDefault = false;
  static config = configList;
  wiggle = 0;
  originalImage: HTMLImageElement | null = null;
  apiContainer!: HTMLElement;

  afterEnable() {
    // .dcg-sliding-interior contains everything (header and body)
    this.apiContainer = document.querySelector(".dcg-sliding-interior")!;
    this.applyConfig();
    this.apiContainer.classList.add("dsm-set-primary-color");
    this.senseDarkReader();
  }

  afterDisable() {
    this.applyColor(DEFAULT_COLOR);
    this.apiContainer.classList.remove("dsm-set-primary-color");
    faviconLink.href = originalHref;
  }

  afterConfigChange() {
    this.applyConfig();
  }

  scaleColor(hex: string, s: number) {
    const parsed = parseCSSHex(hex);
    const [r, g, b] = parsed ?? [0, 0, 0];
    s *= 255;
    return `${r * s + this.wiggle}, ${g * s}, ${b * s}`;
  }

  applyColor(hex: string) {
    this.wiggle = 0.1 - this.wiggle;
    for (const [key, scale] of Object.entries(colorMapping)) {
      const s = this.scaleColor(hex, scale);
      this.apiContainer.style.setProperty(key + "-rgb", s);
    }

    // Must be timeoutted because it relies on the calculator updating settings, which throws an error
    setTimeout(() => {
      (this.calc as any).updateSettings({ accentColor: hex });
      const calcApiContainer = document.querySelector(".dcg-container") as
        | HTMLElement
        | undefined;

      if (calcApiContainer) {
        for (const prop of calcApiContainer.style) {
          if (prop.startsWith("--dcg-accent-color")) {
            // Copy over --dcg-accent-color, --dcg-accent-color-shaded-10, etc.
            this.apiContainer.style.setProperty(
              prop,
              calcApiContainer.style.getPropertyValue(prop)
            );
          }
        }
      }
    });
  }

  applyHexToFavicon(hex: string) {
    if (this.originalImage) {
      this.applyHexToOldFavicon(hex);
    } else {
      const image = new Image();
      image.onload = () => {
        this.originalImage = image;
        this.applyHexToOldFavicon(hex);
      };
      image.src = faviconLink.href;
    }
  }

  applyHexToOldFavicon(hex: string) {
    const [r, g, b] = parseCSSHex(hex) ?? [0, 0, 0];
    const [hue, sat, val] = getHSVfromRGB(r, g, b);

    if (!this.originalImage) return;
    const canvas = document.createElement("canvas");
    ({ naturalWidth: canvas.width, naturalHeight: canvas.height } =
      this.originalImage);
    const ctx = canvas.getContext("2d");
    if (ctx === null) return;
    const defaultHslValues = {
      graphing: [130, 1, 0.73],
      "geometry-calculator": [285, 0.67, 0.8],
      "graphing-3d": [300, 0.69, 0.95],
    };
    const [bhue, bsat, bval] =
      defaultHslValues[this.cc.graphSettings.config.product];
    ctx.filter = `saturate(${sat / bsat})
    brightness(${val / bval})
    hue-rotate(${hue - bhue}deg)`;
    ctx.drawImage(this.originalImage, 0, 0);
    faviconLink.href = canvas.toDataURL("image/png");
    ctx.clearRect(0, 0, canvas.width, canvas.height);
  }

  /** Wait for up to 5 seconds for Dark Reader to add its own style. Immediately
   * re-update the colors since Dark Reader sometimes does some funny stuff. */
  senseDarkReader() {
    const observer = new MutationObserver((mutations) => {
      for (const m of mutations) {
        if (
          [...m.addedNodes].some((x) =>
            (x as HTMLElement).classList.contains("darkreader")
          )
        ) {
          this.applyColor(this.settings.primaryColor);
          observer.disconnect();
        }
      }
    });
    observer.observe(document.head, {
      attributes: false,
      childList: true,
      subtree: false,
    });
    setTimeout(() => observer.disconnect(), 5000);
  }

  applyConfig() {
    this.applyColor(this.settings.primaryColor);
    if (this.settings.doFavicon) {
      this.applyHexToFavicon(this.settings.primaryColor);
    } else {
      faviconLink.href = originalHref;
    }
  }
}
