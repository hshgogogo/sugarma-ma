interface FeishuRequestAccessResult {
  code: string
}

interface FeishuRequestAccessError {
  errno?: number
  errString?: string
}

interface FeishuRequestAuthCodeResult {
  code: string
}

interface FeishuRequestAuthCodeError {
  errString?: string
}

interface FeishuRequestAccessOptions {
  appID: string
  scopeList: string[]
  success: (res: FeishuRequestAccessResult) => void
  fail: (err: FeishuRequestAccessError) => void
}

interface FeishuRequestAuthCodeOptions {
  appId: string
  success: (res: FeishuRequestAuthCodeResult) => void
  fail: (err: FeishuRequestAuthCodeError) => void
}

interface FeishuTt {
  requestAccess?: (options: FeishuRequestAccessOptions) => void
  requestAuthCode?: (options: FeishuRequestAuthCodeOptions) => void
  showToast?: (options: Record<string, unknown>) => void
  showModal?: (options: Record<string, unknown>) => void
  showActionSheet?: (options: Record<string, unknown>) => void
  showLoading?: (options: Record<string, unknown>) => void
  hideLoading?: () => void
  setNavigationBar?: (options: Record<string, unknown>) => void
  setNavigationBarColor?: (options: Record<string, unknown>) => void
  onRightNavigationBarClick?: (callback: (res: unknown) => void) => void
  closeWindow?: () => void
}

interface H5SdkConfigOptions {
  appId: string
  timestamp: number
  nonceStr: string
  signature: string
  jsApiList: string[]
  onSuccess: (res?: unknown) => void
  onFail: (err?: unknown) => void
}

interface H5Sdk {
  config: (options: H5SdkConfigOptions) => void
  error?: (callback: (err: unknown) => void) => void
}

interface Window {
  tt: FeishuTt
  h5sdk: H5Sdk
}
