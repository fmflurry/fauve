// jsdom draws nothing and plays nothing. It answers "nothing" to both of these and prints
// "Not implemented" each time, which hides a real warning. A test that needs more spies on them.
HTMLCanvasElement.prototype.getContext = () => null;
HTMLMediaElement.prototype.pause = () => undefined;
