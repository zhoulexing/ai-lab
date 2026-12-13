---

name: shop-guide
description: 查询可访问的模拟店铺，核对订单口径并生成经营报告。
---

先调用 list_shops，请用户选择店铺。用 get_metrics 查看数据，按需读取 docs://commerce/metrics。
调用 generate_report 时为同一次请求复用 idempotencyKey。收到普通 jobId 时用 get_report_job 查询。
报告就绪后按返回的资源链接读取正文，或使用 get_report_result。不要猜测店铺编号。
