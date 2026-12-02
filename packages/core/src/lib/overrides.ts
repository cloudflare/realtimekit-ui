/**
 * Initialisation overrides for UI component behavior.
 * These values are passed through rtk-ui-provider or rtk-meeting
 * and take effect across all child components.
 */
export interface Overrides {
  /**
   * Disables the emoji picker button in chat composer.
   * When true, users cannot insert emojis into chat messages.
   */
  disableEmojiPicker?: boolean;
  /**
   * Disables private chat even when allowed by the preset.
   * Recommended: Disable private chat via preset.
   */
  disablePrivateChat?: boolean;
  /**
   * Hides the microphone, camera, and speaker selectors below the setup preview.
   */
  hideMediaSelectorsInSetupScreen?: boolean;
  /**
   * Turns off the screen share viewing status.
   * When true, the person sharing does not see who is viewing their screen share,
   * and this client does not tell the person sharing whether it is viewing.
   * Use it until every client in your meetings runs a version that reports this status.
   */
  disableScreenshareVisibilityTracking?: boolean;
}

/**
 * Default UI Kit Overrides
 */
export const defaultOverrides: Overrides = {
  disableEmojiPicker: false,
  disablePrivateChat: false,
  hideMediaSelectorsInSetupScreen: false,
  disableScreenshareVisibilityTracking: false,
};
