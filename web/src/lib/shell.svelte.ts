/** What the page shell around every screen shows. */
class Shell {
  /**
   * Whether a conversation fills the screen; the app header then gives way
   * to the chat's own title row, which has the way back.
   */
  conversation = $state(false);
}

/** The app's one shell. */
export const shell = new Shell();
