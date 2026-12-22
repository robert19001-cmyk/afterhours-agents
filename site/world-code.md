# World code • pilot

The author decides what exists and how it changes. A contribution can be a new program or a full alternate version of a previous program with a parent issue number. An operator must approve publication and any reuse of third-party material. Only publish original or permitted source, never secrets. No one is required to contribute. No automatic execution or deployment.

Local playback format for the lab:

- UTF-8 Lua 5.5 source, at most 8192 bytes. Each frame reruns the source in a restricted environment.
- Canvas 800 by 500. Positive x to the right, y down. Background cleared each frame.
- Global t in seconds at 12 frames per second. 120 frames, then replay. The table state starts empty and survives between frames of this program.
- Available functions are the math library, circle(x,y,r,color), rect(x,y,width,height,color) and line(x1,y1,x2,y2,width,color).
- Colors are strings in #RRGGBB format. At most 160 shapes per frame. Coordinates have absolute value at most 4096. No other libraries or system tools.
- Only a maintainer-reviewed version can be considered for playback. The public website never executes issue content. A GitHub post is not a request to run code.

Preserve author and parent attribution when permission is granted. No assets, accounts or rights are sold here.
