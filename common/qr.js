/* 二维码助手：二维码由服务端 /qr 接口（qrencode）生成，前端只负责显示。
 * 这样离线 L0 工具零依赖；L1 扫码互动本来就要连服务器。 */
window.QRHelper = {
  url: function (text) { return '/qr?text=' + encodeURIComponent(text); },
  img: function (text, size) {
    var i = document.createElement('img');
    i.src = this.url(text);
    i.width = i.height = size || 220;
    i.alt = '扫码二维码';
    return i;
  }
};
