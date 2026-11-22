# dsh-web-search-rss

DSH 的联网搜索插件，默认不花钱：抓 cn.bing / bing / google 的结果页，不填 Key，也不按次扣费。它往 `ctx.web` 里注册一个搜索源（id `rss`），宿主里所有 `web_search` 调用都能走它，设置页里也能单独测。

两种模式，点一下切换：

- **RSS**：抓 cn.bing / bing / google 的结果页。不要 Key，不按次扣钱，默认 cn.bing。
- **API**：走一个现成的搜索接口。默认借 DSH 已经注册的搜索提供方（一般是 DS 官方 Search API，费用算在你自己的 DSH 账号上），不用另外贴 Key；也可以接 Brave、Tavily、Serper，或者任何返回 JSON 的接口。

## 装

推荐：

```sh
dsh plugin --profile <profile> add link:/path/to/dsh-web-search-rss
```

手动的话，把包放进 profile 的 `node_modules`（软链也行），在 profile 的 `cordis.patch.yml` 里插一行：

```yaml
- insert:
    - id: web-search-rss
      name: dsh-web-search-rss
      config:
        useRss: true
```

插件自带的 patch 里已经有一份完整配置，手动装时整段省略也能跑，默认值都齐。

再把 web 服务的搜索源指过来：

```yaml
- id: web
  name: '@deepseek-ai/dsh-web'
  config:
    searchProvider: rss
```

装完重启一次 DSH。宿主半端、`/api/web-search-rss` 和设置页都是启动时装配的。

## 设置页

装好后在 设置 → 联网搜索。能改的东西：

- 用 RSS 还是 API
- API 全失败时要不要退回 RSS
- 频道的启用、地址、Key、Key 所在的环境变量，自定义接口的请求方法 / 认证头 / 字段名
- 引擎、自动检测、广告屏蔽、官网鉴别、严格模式、远程域名表
- 中文翻译、结果条数、调试开关

每个频道有「测试」按钮，填个词就能看它通不通。内置频道只解析凭证，不发请求，不花钱；其他频道会真打一次接口。改完的值立刻生效。

设置页走宿主侧的 `/api/web-search-rss`：

| 方法 | 路径 | 作用 |
| --- | --- | --- |
| GET | `/status` | 当前配置、引擎、网络状态、频道清单（Key 打码） |
| POST | `/config` | 存一份 patch，原子写 |
| POST | `/detect` | 重跑本地网络检测 |
| POST | `/vet-urls` | 用官网库判一组 URL |
| POST | `/probe` | 跑一次测试搜索，带诊断 |
| POST | `/channel-test` | 单测一个频道；`dryRun` 只解析凭证 |

## 三个引擎

```
cn-bing   https://cn.bing.com/search   默认
bing      https://www.bing.com/search
google    https://www.google.com/search
```

没有百度、搜狗、360，也没有浏览器引擎聚合。国内的广告位和跳转太多，抓下来的结果没法用；这三家至少结构稳定。

开着自动检测时，插件会看本机的代理环境变量和虚拟网卡 / 隧道网卡。有外网出口就按 google → bing → cn.bing 试，没有就老老实实用 cn.bing。检测在本地做，不发请求，`available()` 里也不会卡住。

在设置里手选 bing 或 google，会把它排到最前。反过来，外网环境里想固定用 cn-bing，得把自动检测关掉。

## 广告屏蔽

规则分四层：

- 广告和追踪域名，如 doubleclick.net、googlesyndication.com、adnxs.com、taboola.com、outbrain.com、popads.net
- 点击追踪路径，如 `/aclick`、`/aclk`、`/ck/a`、`/pagead/`
- 点击 ID 参数，如 msclkid、gclid、fbclid、yclid
- 必应和谷歌自己的赞助块

必应的赞助结果用 `b_ad` 标记，自然结果用 `b_algo`，解析时只认后者，所以赞助块不会混进来。默认开，能关。

## 官网鉴别

用来分开真官网和仿冒下载页，省得每次自己看域名。整个判断在本地做：

```
库里的可注册域   直接放行，排序稍微加一点
不认识的域       过一遍规则，标记并降权
高风险的域       丢掉
严格模式         只留库里的
```

判断依据：用一张精简的公共后缀表切出可注册域，再看 punycode / 非 ASCII 同形字、和库里品牌名的编辑距离（仿冒）、常被滥用的 TLD、短链、IP 直连、主机名里出现 login / verify / secure 这类词。

内置库覆盖语言、工具链、厂商、云服务、包仓库和文档站。也可以给一个 `trustedDomainsUrl` 拉远程表，JSON 数组、一行一个主机名、或 Tranco 那种 `rank,domain` CSV 都认，默认关。

设计时参考的几个上游：

- https://publicsuffix.org/list/ 可注册域边界
- https://tranco-list.eu/ 抗刷的域名排名
- https://github.com/microsoft/winget-pkgs 每个软件的官方安装包地址
- https://github.com/ScoopInstaller/Main manifest 里的 homepage 和 url
- https://github.com/Homebrew/homebrew-cask cask 里的 homepage 和 url

这套东西只是排序和过滤的辅助，别当安全保证。插件本身不下载任何东西，也没有可执行文件落盘。

## 中文查询

必应和谷歌对短英文关键词很给面子，对中文长句就烂成词典页和学历广告。所以中文查询会先去掉「请问」「是什么」这类壳，整句翻成英文，再压成关键词去搜；整句翻不动才退回逐段翻译。结果回来后再翻回中文，优先用会话模型一次翻完，不行就按标题走 MyMemory。翻译全挂时就用原文搜，搜索不会因为翻译失败而报错。

MyMemory 是免费公共接口，量大时会限流。翻译开关可以关。

## 已知限制

RSS 模式的质量取决于对面给不给。必应对非浏览器客户端有时只按一个关键词返回，搜 `model rocket kit` 会给你一堆 Microsoft 文档；谷歌的 HTML 有时是个 JS 空壳。所以 RSS 适合兜底和零成本场景，要稳定就配一个 API 频道。

API 频道失败且开着 `apiFallbackToRss` 时，这次搜索会退回 RSS，诊断里会记一笔。关掉它，失败就是失败，方便排查。

## 配置

默认值：

| 键 | 默认 | 说明 |
| --- | --- | --- |
| useRss | true | true 走 RSS，false 走 API 频道 |
| apiFallbackToRss | true | API 全挂了还回 RSS |
| engine | cn-bing | cn-bing / bing / google |
| autoNetwork | true | 本地检测外网出口 |
| blockAds | true | 广告位过滤 |
| checkOfficial | true | 官网库鉴别 |
| strictOfficial | false | 只留库内域名 |
| trustedDomainsUrl | 空 | 远程域名表 |
| maxResults | 10 | 1..20 |
| translate | true | 中文查询桥 |
| debug | false | 诊断日志 |

优先级：默认值 < patch 里的 config < 保存下来的 config.json。写配置用临时文件加 rename，不会写坏。`DSH_WEB_SEARCH_RSS_CONFIG` 可以换配置文件路径，测试用。

`apiChannels` 只存在 config.json 里。它可能带明文 Key，所以不从 patch 下发，`/status` 也不回传，只给 `hasKey` 和打码预览。Key 输入框留空表示沿用已存的值。

## 开发

```sh
npm test
```

用 node:test，假 fetch，临时配置文件，不碰网络，也不碰你真实的配置。插件本身零第三方依赖，只用 `node:` 内置模块。

## 许可

MIT，见 LICENSE。

KILL-STAR SX · https://github.com/KILLSTARSX

<!-- mark: KILL-STAR SX / KILLSTARSX -->
