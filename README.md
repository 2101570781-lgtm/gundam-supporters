# 爱发电赞助名单自动同步

这套接入将爱发电的付款留言转换成公开显示名，发布到 GitHub Pages，供 VRChat 大厅名单板定时读取。地图端不接触爱发电 API Token。

## 当前进度

- 已实现服务端同步脚本、GitHub Actions 工作流和 Unity 读取脚本。
- 已用模拟订单测试付款筛选、匿名、去重、分页、失败保护和公开数据范围。
- 公开托管仓库为 2101570781-lgtm/gundam-supporters。真实爱发电凭据尚待配置，付款自动同步尚未完成联调。
- 本目录是独立部署目录。创建仓库时将本目录内容放在仓库根目录，保留隐藏的 .github 目录。

## 玩家如何填写

在付款留言里单独写一行以下内容，将显示名替换成自己愿意公开的 VRChat 显示名。

    VRC: 你的显示名

也兼容 VRChat ID 和中文全角冒号。其他行的留言不会发布。留空表示匿名支持，VRC: PRIVATE 表示该付款账号选择匿名。

请在爱发电页面提前告知玩家，这一行会公开显示在地图和公开名单文件中，不要填写手机号、邮箱、真实姓名或私人联系信息。

这里填写的是显示名。usr_ 开头的内部账号 ID 不会被解析成昵称。这套功能用于公开致谢，留言也不能证明填写者拥有某个 VRChat 账号，因此没有据此授予付费权能。

## 部署

1. 在你自己的 GitHub 账号下创建一个仓库，默认分支使用 main。将本目录作为仓库根目录上传。公开仓库内只能放本来就允许公开的代码和名单。
2. 在仓库的 Settings → Secrets and variables → Actions 中添加 AFDIAN_USER_ID 和 AFDIAN_API_TOKEN 两个 Repository secrets。它们来自爱发电开发者后台。不要写进代码、Unity Inspector、聊天或普通配置文件。
3. 在 Settings → Pages 中，将部署来源选为 GitHub Actions。
4. 在 Actions 中手动运行 Sync public supporter roster。检查 sync 和 deploy 两个作业均成功。
5. 在 Pages 给出的站点地址后加 /supporters.txt。确认第一行是 #GM2-SUPPORTERS-V1，后续只有允许公开的名字。
6. Unity 场景中选中 09 - Supporter roster，把这个完整 HTTPS 地址填进 Roster Url，保持 Online Enabled 开启。保存场景并重新发布世界一次。

首次接入可以手动运行工作流并勾选 manual_only，仅发布 manual-supporters.txt 中的名单，用来验证 Pages 和地图读取。这个选项会替换完整公开名单，仅用于尚未接通自动订单的初次部署。配置凭据后请取消勾选再运行，以启用订单查询。定时执行和普通推送不会自动降级为手动名单，接口失败时仍保留上一份公开数据。

之后只更新网上名单即可，已发布的世界会继续读取同一地址。更换 URL 则仍需更新世界。

## 更新频率与限制

工作流计划每五分钟查询一次完整订单列表，地图默认每六十秒重新读取公开文件。付款后还会经过任务排队、Pages 部署和缓存，因此不能承诺五分钟内或即时到账。

GitHub 官方说明定时工作流可能延迟或被丢弃。公开仓库连续六十天没有活动时，定时工作流会自动停用，需要在 Actions 中恢复。此方案适合名单致谢。如果之后需要更低延迟，可以增加服务端 Webhook，仍应回查订单。

VRChat 的字符串下载可信域名包括 *.github.io 和 gist.githubusercontent.com，未包含普通 raw.githubusercontent.com。这里使用 GitHub Pages 的 *.github.io 地址。不要把 GitHub 文件浏览页面链接填进地图。

刷新失败或文件格式不对时，运行中的地图保留上次成功名单。玩家重新进入世界时，先显示打包时的本地名单，再尝试联网。没有使用跨会话磁盘缓存。

客户端和同步脚本的名单上限均为 1,048,576 个 UTF-16 代码单元，单个显示名上限为 64。每页仍为 24 人，页数由数据自动计算。

## 名单维护

- 自动名单只收录交易成功、实付金额大于零且明确填写公开名字的订单。
- 同一个付款账号以最新一笔明确填写的公开或匿名选择为准，同名忽略大小写去重。
- manual-supporters.txt 是云端手动补录文件，一行一个公开名字。已保留现有的 雨无正yuwuzheng。
- hidden-supporters.txt 是人工隐藏文件，一行一个需要隐藏的显示名，优先于手动和自动名单。
- 空白、注释和重复名字不会占用名额。名字中的富文本标签和控制字符会被拒绝。
- 同步任务出错时不会部署空名单，上一份 Pages 文件继续可用。接口字段不符合预期也会停止发布，需在 Actions 查看不含订单内容的错误。
- 官方文档没有完整承诺退款状态的变化，暂不承诺退款后自动撤名。需要撤名时使用 hidden-supporters.txt，并在真实账号联调时核对退款行为。

## Unity 本地名单

本地文件保留在 Assets/GM2Drive/TrainingRange/FederationBase/Supporters.txt，一行一个名字。

保存该文件并由 Unity 重新导入时，编辑器会刷新预览。也可以通过 GM2 → Sponsor board → Refresh local name preview 手动刷新。编辑器刷新会将名单预览标记为场景修改，保存后进入世界的本地兜底名单才会随下一次发布更新。

联网成功后以云端完整名单为准，所以正式部署后应在云端 manual-supporters.txt 中补录长期保留的名字。本地文件主要用于开发预览和离线兜底。

场景升级只连接已有按钮和增加联网提示，不重建板件。三个语言按钮和两个翻页按钮转发给唯一控制器，避免多个组件各自覆盖 UI。

## 测试

需要 Node.js 22 或更新版本，无需安装第三方包。在本目录运行以下命令。

    node --test

真实订单还需要完成一次人工验收。先确认爱发电后台权限和密钥有效，再让一笔合法付款使用公开名字备注，检查工作流输出和地图显示。不要在日志或公开仓库中保存接口原始响应。退款和修改备注的行为也应在真实账号上核对。

## 官方资料

- [爱发电 Webhook 与 API 文档](https://afdian.com/p/9c65d9cc617011ed81c352540025c377)
- [爱发电开发者后台](https://ifdian.net/dashboard/dev)
- [VRChat String Loading](https://creators.vrchat.com/worlds/udon/string-loading/)
- [GitHub 定时工作流说明](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows#schedule)
- [GitHub Pages 自定义工作流](https://docs.github.com/en/pages/getting-started-with-github-pages/using-custom-workflows-with-github-pages)

爱发电字段说明已通过官方文章的公开内容接口核对，包括 remark、status、total_amount、user_private_id 和分页格式。代码中的签名测试使用了官方示例值，没有使用真实密钥。
