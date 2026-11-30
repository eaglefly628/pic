const mobile = /^https:\/\/m\.fang\.com\/xiaoqu\/([a-z]{2,12})\/(\d+)\.html$/i;
const desktop = /^https:\/\/fangjia\.fang\.com\/([a-z]{2,12})\/process\/(\d+)\.htm$/i;

function allowed(value) {
  if (typeof value !== 'string') return null;
  const match = value.match(mobile) || value.match(desktop);
  return match ? `https://m.fang.com/xiaoqu/${match[1].toLowerCase()}/${match[2]}.html` : null;
}

export async function propertyPriceApi(request, json, fetchPage = fetch) {
  const params = new URL(request.url).searchParams;
  const source = params.get('url');
  const target = allowed(source);
  if (!target || request.method !== 'GET') return json({ok:false,error:'请使用房天下小区详情页或查房价页面链接'},400);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 20000);
  try {
    const response = await fetchPage(target, {
      headers: {'User-Agent':'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148', Accept:'text/html'},
      signal: controller.signal,
      redirect: 'follow',
    });
    if (!response.ok || !allowed(response.url)) throw new Error('价格来源页面无法读取');
    if (Number(response.headers.get('content-length')) > 800000) throw new Error('价格页面过大，未更新估值');
    const page = await response.text();
    if (page.length > 800000) throw new Error('价格页面过大，未更新估值');
    const title = page.match(/<title[^>]*>(.*?)<\/title>/is)?.[1]?.replace(/<[^>]+>/g,'').replace(/&amp;/g,'&').trim();
    if (!title) throw new Error('来源页面缺少小区信息，未更新估值');
    const match = page.match(/class="top-price"[^>]*>.*?<strong>\s*([\d,]+)\s*<\/strong>\s*元\/㎡.*?小区参考价/is);
    if (!match) throw new Error('来源页面没有可识别的小区参考价，未更新估值');
    const unitPrice = Number(match[1].replaceAll(',',''));
    if (!Number.isInteger(unitPrice) || unitPrice < 100 || unitPrice > 2000000) throw new Error('参考价超出合理范围，未更新估值');
    return json({ok:true,unitPrice,basis:'reference',source,sourceLabel:'房天下小区参考价（非成交价）',sourceCommunity:title.split(/详情|房价走势|多少钱一平/)[0].trim() || title});
  } catch (error) {
    return json({ok:false,error:error.name === 'AbortError' ? '价格来源读取超时' : error.message || '价格服务暂时不可用'},502);
  } finally {
    clearTimeout(timer);
  }
}
