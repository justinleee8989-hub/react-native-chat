# 打开会话耗时测试结果

> 填写说明见 [`OPEN_CHAT_PERF.md`](OPEN_CHAT_PERF.md)。时间单位都是 ms，从 `tap` 开始算。
> "热"指第 2–4 次打开的中位数，"冷"指第 1 次打开。原始日志放在 `logs/` 下。

## 环境

- 机型：
- Android 版本：
- 构建：release（arm64-v8a）
- 分支 / commit：
- 是否开着开发者选项里的"动画缩放"（不是 1x 请注明）：

## 第一轮：挂载时机（anim: default）

| 会话 | mount | 冷：首次渲染<br>`ChatScreen first render` | 热：首次渲染 | 热：页面出现<br>`ChatScreen onLayout` | 热：Chat 挂载<br>`Chat mount start` | 热：列表布局<br>`list onLayout` | 热：内容就绪<br>最后一行 `list content size` | content size 行数 | 热：转场结束<br>`transition end` | 最大 long frame | 主观感受 |
|---|---|---|---|---|---|---|---|---|---|---|---|
| Noah Brown | immediate | | | | | | | | | | |
| Noah Brown | nextFrame | | | | | | | | | | |
| Noah Brown | afterTransition | | | | | | | | | | |
| Max Ivanov | immediate | | | | | | | | | | |
| Max Ivanov | nextFrame | | | | | | | | | | |
| Max Ivanov | afterTransition | | | | | | | | | | |
| Anna Petrova | immediate | | | | | | | | | | |
| Anna Petrova | nextFrame | | | | | | | | | | |
| Anna Petrova | afterTransition | | | | | | | | | | |
| Emma Wilson | immediate | | | | | | | | | | |
| Emma Wilson | nextFrame | | | | | | | | | | |
| Emma Wilson | afterTransition | | | | | | | | | | |
| AI Assistant | immediate | | | | | | | | | | |
| AI Assistant | nextFrame | | | | | | | | | | |
| AI Assistant | afterTransition | | | | | | | | | | |

第一轮体感最好的挂载模式：

## 第二轮：转场动画（mount: 第一轮最好的模式）

| 会话 | anim | 热：页面出现 | 热：内容就绪 | 热：转场结束 | 最大 long frame | 主观感受 |
|---|---|---|---|---|---|---|
| Max Ivanov | default | | | | | |
| Max Ivanov | slide_from_right | | | | | |
| Max Ivanov | fade | | | | | |
| Max Ivanov | none | | | | | |
| Anna Petrova | default | | | | | |
| Anna Petrova | slide_from_right | | | | | |
| Anna Petrova | fade | | | | | |
| Anna Petrova | none | | | | | |

## 其它观察

- 有没有出现异常（白屏、闪烁、消息跳动、输入框位置不对、草稿丢失、未读分隔条位置不对等）：
- 哪个组合整体感觉最好：
- 还有什么想补充的：
