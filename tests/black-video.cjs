'use strict';
// Simulate decoders which return valid times and dimensions but black
// pictures on canvas. Leave image, canvas and ImageData paths untouched.
module.exports=function blackVideo() {
  window.badDraws=0;
  for(const cls of [CanvasRenderingContext2D,globalThis.OffscreenCanvasRenderingContext2D].filter(Boolean)){
    const draw=cls.prototype.drawImage;
    cls.prototype.drawImage=function(image,...args){
      if(image instanceof HTMLVideoElement || (globalThis.VideoFrame && image instanceof VideoFrame)){
        window.badDraws++;
        this.save();this.fillStyle='#000';this.fillRect(0,0,this.canvas.width,this.canvas.height);this.restore();
        return;
      }
      return draw.call(this,image,...args);
    };
  }
};
