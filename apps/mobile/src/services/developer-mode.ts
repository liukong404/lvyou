/**
 * 开发者模式：仅在本地联调时开启，普通用户界面不出现网关地址、访问令牌与模型 Key 配置。
 * 在「我的」页连续点击版本号 7 次切换。
 */
export const DEVELOPER_MODE_STORAGE_KEY = 'lvyou.developer.v1';

export function isDeveloperMode(): boolean {
  try {
    return uni.getStorageSync(DEVELOPER_MODE_STORAGE_KEY) === true;
  } catch (error) {
    console.warn('[lvyou] 读取开发者模式失败', error);
    return false;
  }
}

export function setDeveloperMode(enabled: boolean): void {
  try {
    uni.setStorageSync(DEVELOPER_MODE_STORAGE_KEY, enabled);
  } catch (error) {
    console.warn('[lvyou] 保存开发者模式失败', error);
  }
}
