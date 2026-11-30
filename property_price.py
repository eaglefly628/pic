"""Read a public Fang.com community reference price; never send private property fields."""
import html
import re
import urllib.request
from urllib.parse import urlsplit


def _allowed(url):
    parts = urlsplit(url)
    mobile = parts.hostname == "m.fang.com" and bool(re.fullmatch(r"/xiaoqu/[a-z]{2,12}/\d+\.html", parts.path))
    desktop = parts.hostname == "fangjia.fang.com" and bool(re.fullmatch(r"/[a-z]{2,12}/process/\d+\.htm", parts.path))
    return (parts.scheme == "https" and parts.port in (None, 443) and (mobile or desktop)
            and not parts.username and not parts.password and not parts.query and not parts.fragment)


def _mobile_url(url):
    parts = urlsplit(url)
    if parts.hostname == "m.fang.com":
        return url
    match = re.fullmatch(r"/([a-z]{2,12})/process/(\d+)\.htm", parts.path)
    if not match:
        raise ValueError("房天下小区链接格式不正确")
    return f"https://m.fang.com/xiaoqu/{match.group(1)}/{match.group(2)}.html"


class _RestrictedRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, request, fp, code, msg, headers, newurl):
        if not _allowed(newurl):
            raise ValueError("价格来源跳转到未允许的网站")
        return super().redirect_request(request, fp, code, msg, headers, newurl)


def fetch_price(url, community, city=""):
    if not isinstance(url, str) or not _allowed(url):
        raise ValueError("请使用房天下小区详情页或查房价页面链接")
    if not isinstance(community, str) or not community.strip() or len(community) > 80:
        raise ValueError("请先填写小区名称")
    if not isinstance(city, str) or len(city) > 40:
        raise ValueError("城市名称无效")
    request = urllib.request.Request(_mobile_url(url), headers={
        "User-Agent": "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148",
        "Accept": "text/html",
    })
    opener = urllib.request.build_opener(_RestrictedRedirect())
    with opener.open(request, timeout=20) as response:
        if not _allowed(response.geturl()):
            raise ValueError("价格来源跳转到未允许的网站")
        raw = response.read(800_001)
    if len(raw) > 800_000:
        raise ValueError("价格页面过大，未更新估值")
    page = raw.decode("utf-8", "replace")
    title_match = re.search(r"<title[^>]*>(.*?)</title>", page, re.I | re.S)
    title = html.unescape(re.sub(r"<[^>]+>", "", title_match.group(1))).strip() if title_match else ""
    if not title:
        raise ValueError("来源页面缺少小区信息，未更新估值")
    source_community = re.split(r"详情|房价走势|多少钱一平", title, maxsplit=1)[0].strip() or title
    match = re.search(r'class="top-price"[^>]*>.*?<strong>\s*([\d,]+)\s*</strong>\s*元/㎡.*?小区参考价', page, re.I | re.S)
    if not match:
        raise ValueError("来源页面没有可识别的小区参考价，未更新估值")
    price = int(match.group(1).replace(",", ""))
    if not 100 <= price <= 2_000_000:
        raise ValueError("参考价超出合理范围，未更新估值")
    return {"ok": True, "unitPrice": price, "basis": "reference", "source": url,
            "sourceLabel": "房天下小区参考价（非成交价）", "sourceCommunity": source_community}
