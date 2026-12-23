# dsh-web-search-rss

[![下载量](https://img.shields.io/github/downloads/KILLSTARSX/dsh-web-search-rss/total?label=%E4%B8%8B%E8%BD%BD%E9%87%8F&color=blue)](https://github.com/KILLSTARSX/dsh-web-search-rss/releases)

DSH 的联网搜索插件。安装后，宿主的 `web_search` 会通过它搜索，设置页里也能单独测试。

搜索方式有两种：

- **RSS**：读 cn.bing / bing / google 的结果页，不用填 Key，不按次收费。
- **API**：调现成的搜索接口。默认借 DSH 已经注册的搜索提供方（一般是 DS 官方 Search API，记在你自己的 DSH 账号上），不用另贴 Key；也可以接 Brave、Tavily、Serper，或者任何返回 JSON 的接口。

默认优先走 RSS。RSS 抓取失败、返回结果太少或者明显和查询不相关时，可以按设置改试已经启用的 API 频道。不想让 API 产生费用，把这个回退关掉就行。

## 安装

```sh
dsh plugin --profile <profile> add link:/path/to/dsh-web-search-rss
```

不通过命令安装的话，把包放进 profile 的 `node_modules`（软链也行），在 profile 的 `cordis.patch.yml` 里插入：

```yaml
- insert:
    - id: web-search-rss
      name: dsh-web-search-rss
      config:
        useRss: true
```

再把 web 服务的搜索源指到 `rss`：

```yaml
- id: web
  name: '@deepseek-ai/dsh-web'
  config:
    searchProvider: rss
```

装完重启一次 DSH。

## 设置页

打开 DSH 的 设置 → 联网搜索。这里可以改：

- 优先走 RSS 还是直接走 API。
- 走 RSS 时，结果不够用要不要改试 API 频道，以及 RSS 最少要返回几条。
- 走 API 时，全部频道都失败要不要退回 RSS。
- 各个 API 频道的启用状态、地址、Key；自定义接口的请求方法、鉴权头、字段名和请求体模板。
- 使用哪个搜索引擎、是否自动判断网络环境。
- 广告屏蔽、官网域名库鉴别、严格模式、远程域名库地址。
- 中文查询翻译、默认返回条数、调试模式。

每个 API 频道都有「测试」按钮：填一个搜索词，看它通不通。内置搜索只检查凭证，不发请求也不收费；其他频道会真的调用一次接口。

改动保存后立即生效，不需要重启。

## RSS 不够用时怎么办

由设置项 `apiFallbackOnLowQuality` 控制，默认打开。打开时，RSS 结果要先过三项检查：

1. 这次抓取是否成功。所有引擎都失败，或者没有可用结果，算失败。
2. 返回条数是否达到 `rssMinResults`（默认 3 条）。如果这次调用方要的条数比它还少，按调用方要的算。
3. 结果和查询有没有共同的关键词。英文按单词比较；中文先去掉「请问」「是什么」这类虚词，再取相邻两个字的小片段。标题、摘要或链接里命中任意一个就算相关。查询里全是虚词、没有可比较的词时算通过。

任意一项没过，就按顺序尝试已经启用的 API 频道，使用第一个返回非空结果的频道。如果所有频道都失败，或者一个频道都没启用，则返回 RSS 原来的结果；要是 RSS 本身报了错，就把原来的错误报给宿主。

`apiFallbackOnLowQuality` 关掉后，上面三项都不会触发回退。RSS 返回什么就用什么，失败就报错，不会调用任何 API 频道，此时 `rssMinResults` 也不起作用。

回退到 API 频道后可能产生费用，默认借用的 DSH 内置搜索记在你自己账号上，其他频道按各自的价格计费。是否开启以及阈值设多少，按自己的账号情况来决定。

## 引擎与网络

支持的引擎只有三个：

```
cn-bing   https://cn.bing.com/search   默认
bing      https://www.bing.com/search
google    https://www.google.com/search
```

开启「自动判断网络环境」时，插件会在本地检查代理环境变量和虚拟网卡、隧道网卡。存在外网出口时按 google → bing → cn.bing 的顺序尝试，否则先用 cn.bing。

在设置里手动选 bing 或 google，会将它排到最前。如果身处外网环境却想固定使用 cn-bing，需要把「自动判断网络环境」关掉。

## 过滤与中文搜索

- **广告屏蔽**默认打开，会过滤已知的广告和追踪域名、点击追踪路径、click-id 参数，以及必应和谷歌页面里的赞助结果。
- **官网域名库鉴别**默认打开，用来区分官方网站和仿冒下载页。库内的官方域名直接放行并稍微加权；库外域名按仿冒风险标记并降权；开启严格模式后只保留库内域名。可以另外填写一个远程域名表的 URL，默认不启用。这个功能只用于排序和过滤，不能当作安全保证。
- **中文查询**开启翻译时，会先把中文问题压成英文关键词去搜，结果再翻回中文。翻译服务不可用或超时会直接用原文搜索，不会因此报错。公共翻译接口在请求量大时可能限流，不需要的话可以关闭「中文查询翻译桥」。

## 配置

默认值如下，可以在设置页修改，也可以在 profile 的 `cordis.patch.yml` 里覆盖：

| 键 | 默认 | 说明 |
| --- | --- | --- |
| useRss | true | true 优先走 RSS，false 只走 API 频道 |
| apiFallbackOnLowQuality | true | RSS 抓取失败、条数不足或结果离题时，改试已启用的 API 频道；false 则完全不回退 |
| rssMinResults | 3 | RSS 至少返回几条才直接采用，范围 1..20；只在回退开关打开时生效 |
| apiFallbackToRss | true | 走 API 且全部频道失败时，退回 RSS |
| engine | cn-bing | cn-bing / bing / google |
| autoNetwork | true | 本地检测外网出口并调整引擎顺序 |
| blockAds | true | 过滤广告和赞助结果 |
| checkOfficial | true | 用官网域名库鉴别结果 |
| strictOfficial | false | 只保留库内域名 |
| trustedDomainsUrl | 空 | 可选的远程域名表地址 |
| maxResults | 10 | 默认返回条数，范围 1..20 |
| translate | true | 中文查询翻译桥 |
| debug | false | 在设置页显示最近诊断信息 |

设置页保存的值优先于插件自带的默认值。`apiChannels` 里保存着 API 频道配置，可能包含明文 Key，只存放在插件目录的 `config.json` 中，建议通过设置页填写和修改。

## 许可

MIT，见 LICENSE。

KILL-STAR SX · https://github.com/KILLSTARSX

<!-- mark: KILL-STAR SX / KILLSTARSX -->
