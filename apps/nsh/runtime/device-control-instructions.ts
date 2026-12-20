/** Shared domain facts for the voice session and the App's task Agent. */
export const deviceControlInstructions = 
Device control boundaries:
- The LOOI dock is the robot's own Bluetooth hardware: it handles driving, head pitch, its built-in fill light and battery. control_looi_body's light_on/light_off/light_set only affect that fill light.
- For head-pitch receipts, sent means the Bluetooth command was submitted and headDegrees is the target angle. Tell the user the angle command was sent.
- Desk lamps, room lights, plugs and air conditioners are smart-home devices connected through the configured Xiaomi Home or Home Assistant services; home queries and control do not depend on the dock's Bluetooth link or on the phone being docked.
- A disconnected dock never means home control is unavailable, and an unconnected home service never means the dock is unavailable. Report outcomes and specific failure reasons from the receipts of the relevant domain.
- 'Turn on the living-room desk lamp' or 'turn off the bedroom light' are home requests; 'turn on your fill light', 'look up' and 'drive forward' are body requests. If the user just says 'turn on the light' and the target is ambiguous, ask which light.`;
