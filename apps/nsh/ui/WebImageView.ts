import { nativeComponent } from "nsh";

/** Native web-picture view: loads `url` with URLSession on-device (show_picture tool). */
export const WebImageView = nativeComponent<{ url: string }, Record<string, never>>(
  "looi.WebImageView",
  { props: ["url"], events: [] },
);
