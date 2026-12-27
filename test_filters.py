#!/usr/bin/env python3
"""Issue #118: no filter choice leads to an empty list.

Taps every platform, tag, store, category and subcategory on the built
home page in a headless browser. Run: python3 test_filters.py
"""
import html
import json
import socket
import sys

import test_site

JS = r"""(async function(){try{
var out=[],taps=0,wait=function(ms){return new Promise(function(k){setTimeout(k,ms)})};
var $=function(s){return document.querySelector(s)},$$=function(s){return [].slice.call(document.querySelectorAll(s))};
var n=function(){taps++;return $$('#grid .tile').length};
var segs=$$('#platform-seg .seg').filter(function(s){return s.style.display!=='none'});
for(var seg of segs){
  $('#category-chips [data-cat=""]').click();await wait(400);seg.click();
  var at=seg.dataset.platform||'all';if(!n())out.push(at);
  $$('#attr-pills .pill,#store-pills .pill').forEach(function(p){p.click();if(!n())out.push(at+' '+p.textContent);p.click()});
  for(var cat of $$('#category-chips .chip').map(function(c){return c.dataset.cat})){
    $('#category-chips [data-cat="'+cat+'"]').click();if(!n())out.push(at+' '+cat);await wait(400);
    if(!cat)continue;
    for(var sub of $$('#subcategory-chips .chip').map(function(c){return c.dataset.subcat})){
      var tap=function(){$('#subcategory-chips [data-subcat="'+sub+'"]').click()};
      tap();if(!n())out.push(at+' '+cat+' '+sub);tap();
    }
  }
}
$('[data-platform=windows]').click();$('#category-chips [data-cat=Games]').click();await wait(400);
$('#subcategory-chips [data-subcat=Players]').click();$('[data-platform=web]').click();await wait(400);
var on=$$('#category-chips .on,#subcategory-chips .on').map(function(x){return x.textContent}).join();
if(on!=='Games'||!n())out.push('windows Players then web: '+on);
document.title=JSON.stringify({taps:taps,empty:out});}catch(e){document.title='ERROR:'+e.message}})();"""


def main():
    if not test_site.CHROME:
        print("FAIL no headless browser on this machine")
        return 1
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        test_site.PORT = s.getsockname()[1]
    srv = test_site.serve()
    try:
        raw = html.unescape(test_site.chrome_eval("", JS, vtb=90000))
    finally:
        srv.shutdown()
    try:
        d = json.loads(raw)
    except ValueError:
        print("FAIL the page did not answer:", raw[:300])
        return 1
    ok = d["taps"] > 200 and not d["empty"]
    print("ok  " if ok else "FAIL",
          f"{d['taps']} choices tapped; empty:", d["empty"][:8])
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())
