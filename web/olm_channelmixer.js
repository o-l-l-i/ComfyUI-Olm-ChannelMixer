import { app } from "../../scripts/app.js";
import { ChannelSliderWidget } from "./channelslider_widget.js";

function removeInputs(node, filter) {
  if (
    !node ||
    node.type !== "OlmChannelMixer" ||
    node.id === -1 ||
    !Array.isArray(node.inputs)
  ) {
    return;
  }
  for (let i = node.inputs.length - 1; i >= 0; i--) {
    if (filter(node.inputs[i])) {
      try {
        node.removeInput(i);
      } catch (error) {
        console.warn(
          `[OlmChannelMixer] Node ${node.id}: skipping input removal (graph not ready):`,
          node.inputs[i].name,
        );
      }
    }
  }
}

function hideWidget(widget, extraYOffset = -4) {
  if (widget) {
    widget.hidden = true;
    widget.type = "hidden";
    widget.computeSize = () => [0, extraYOffset];
  }
}

function getSlotAreaBottom(node) {
  const slotHeight = LiteGraph?.NODE_SLOT_HEIGHT ?? 20;
  let bottom = 0;

  const updateFromSlot = (isInput, index) => {
    try {
      const pos = node.getConnectionPos(isInput, index);
      if (Array.isArray(pos) || ArrayBuffer.isView(pos)) {
        bottom = Math.max(bottom, pos[1] - node.pos[1] + slotHeight * 0.5);
      }
    } catch (error) {}
  };

  for (let i = 0; i < (node.inputs?.length ?? 0); i++) {
    updateFromSlot(true, i);
  }

  for (let i = 0; i < (node.outputs?.length ?? 0); i++) {
    updateFromSlot(false, i);
  }

  if (bottom <= 0) {
    const rows = Math.max(
      node.inputs?.length ?? 1,
      node.outputs?.length ?? 1,
      1,
    );
    bottom = (node.constructor?.slot_start_y ?? 0) + rows * slotHeight;
  }

  return bottom;
}

function getWidgetHeight(widget, nodeWidth) {
  if (typeof widget?.computeSize !== "function") return 0;

  const size = widget.computeSize([nodeWidth]);
  return Number.isFinite(size?.[1]) ? size[1] : 0;
}

function getVisibleWidgetAreaBottom(node) {
  const visibleWidgets = (node.widgets ?? []).filter(
    (widget) => !widget.hidden,
  );
  let positionedBottom = 0;
  let stackedHeight = 0;

  for (const widget of visibleWidgets) {
    const height = getWidgetHeight(widget, node.size?.[0] ?? 0);
    stackedHeight += height;

    for (const yKey of ["y", "last_y"]) {
      const y = widget[yKey];
      if (Number.isFinite(y)) {
        positionedBottom = Math.max(positionedBottom, y + height);
      }
    }
  }

  if (positionedBottom > 0) {
    return positionedBottom;
  }

  const slotBottom = getSlotAreaBottom(node);
  return stackedHeight > 0 ? slotBottom + stackedHeight + 8 : slotBottom;
}

function getCustomLayout(node) {
  const sliderSpacing = 40;
  const topPadding = 42;
  const previewGap = 25;
  const bottomPadding = 20;
  const slotBottom = getSlotAreaBottom(node);
  const widgetBottom = getVisibleWidgetAreaBottom(node);
  const startY = Math.max(slotBottom, widgetBottom) + topPadding;
  const sliderCount = node.custom_widgets?.length ?? 3;
  const previewY = startY + sliderCount * sliderSpacing + previewGap;
  const availableHeight = Math.max(0, node.size[1] - previewY - bottomPadding);

  return {
    sliderSpacing,
    startY,
    previewY,
    previewSize: Math.max(40, Math.min(node.size[0] * 0.95, availableHeight)),
  };
}

function hideDefaultWidgets(node, filter) {
  for (let i = node.widgets.length - 1; i >= 0; i--) {
    const widget = node.widgets[i];
    if (filter(widget)) {
      widget.hidden = true;
    }
  }
}

function initNodeProperties(node) {
  node.properties = node.properties || {};
  if (!node.properties.mixer_values) {
    node.properties.mixer_values = JSON.parse(
      JSON.stringify(DEFAULT_MIXER_VALUES),
    );
  }
  if (!node.properties.selected_channel) {
    node.properties.selected_channel = "Red";
  }
}

function updateHiddenWidget(node, outputChannel, inputChannel, value) {
  const widgetName = `${inputChannel.toLowerCase()}_in_${outputChannel.toLowerCase()}`;
  const widget = node.widgets.find((w) => w.name === widgetName);
  if (widget) {
    widget.value = value;
  }
}

function updateMixerProperty(node, outputChannel, inputChannel, value) {
  const c = inputChannel.charAt(0).toLowerCase();
  node.properties.mixer_values[outputChannel][c] = value;
  updateHiddenWidget(node, outputChannel, inputChannel, value);
}

function createPreviewUpdateFunction(node) {
  let debounceTimer = null;
  return () => {
    clearTimeout(debounceTimer);
    debounceTimer = setTimeout(() => {
      const mixer = node.properties.mixer_values;
      const matrix = [
        [mixer.Red.r, mixer.Red.g, mixer.Red.b],
        [mixer.Green.r, mixer.Green.g, mixer.Green.b],
        [mixer.Blue.r, mixer.Blue.g, mixer.Blue.b],
      ];
      const payload = {
        matrix: matrix,
      };
      fetch(
        `/olm/api/channelmixer/update?key=${encodeURIComponent(node.previewCacheKey)}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        },
      )
        .then((res) => res.json())
        .then((data) => {
          if (data.status === "success" && data.updatedimage) {
            const img = new Image();
            img.onload = () => {
              node._previewImage = img;
              node.setDirtyCanvas(true, true);
            };
            img.src = data.updatedimage;
          }
        })
        .catch((err) => {
          console.warn("Preview update failed", err);
        });
    }, 100);
  };
}

function createChannelSlider(node, inputChannel, color, onChange) {
  const channelKey = inputChannel.charAt(0).toLowerCase();
  const label = inputChannel;

  return new ChannelSliderWidget(
    node,
    `slider_${channelKey}`,
    0,
    (value) => {
      const outputChannel = node.properties.selected_channel;
      onChange(outputChannel, inputChannel, value);
      node.requestPreviewUpdate();
    },
    {
      label,
      color,
    },
  );
}

const DEFAULT_MIXER_VALUES = {
  Red: { r: 1.0, g: 0.0, b: 0.0 },
  Green: { r: 0.0, g: 1.0, b: 0.0 },
  Blue: { r: 0.0, g: 0.0, b: 1.0 },
};

app.registerExtension({
  name: "olm.color.channelmixer",

  async beforeRegisterNodeDef(nodeType, nodeData, app) {
    if (nodeData.name !== "OlmChannelMixer") return;

    nodeType.prototype.getWidget = function (name) {
      return this.widgets.find((w) => w.name === name);
    };

    nodeType.prototype.getWidgetValue = function (name, fallback = null) {
      return this.widgets.find((w) => w.name === name)?.value || fallback;
    };

    nodeType.prototype.setWidgetValue = function (widgetName, val) {
      const widget = this.getWidget(widgetName);
      if (widget && val !== null && val !== undefined) {
        widget.value = val;
      }
    };

    nodeType.prototype.getWidgetValSafe = function (name) {
      const widget = this.getWidget(name);
      return widget ? widget.value : null;
    };

    this.resizable = true;
    this.properties = this.properties || {};

    const originalOnNodeCreated = nodeType.prototype.onNodeCreated;
    const originalOnDrawForeground = nodeType.prototype.onDrawForeground;
    const originalOnConfigure = nodeType.prototype.onConfigure;
    const onExecutedOriginal = nodeType.prototype.onExecuted;

    nodeType.prototype.onNodeCreated = function () {
      originalOnNodeCreated?.call(this);

      const node = this;

      hideWidget(node.getWidget("version"), -60);
      hideDefaultWidgets(
        node,
        (w) => w.type === "number" || w.type === "slider",
      );

      initNodeProperties(node);

      node.requestPreviewUpdate = createPreviewUpdateFunction(node);
      node.custom_widgets = [];

      node.addWidget(
        "combo",
        "Output Channel",
        node.properties.selected_channel,
        (value) => {
          node.properties.selected_channel = value;
          node.updateSlidersUI();
        },
        { values: ["Red", "Green", "Blue"] },
      );

      const updateMixer = (output, input, val) =>
        updateMixerProperty(node, output, input, val);

      node.sliderR = createChannelSlider(node, "Red", "#ff0000", updateMixer);
      node.sliderG = createChannelSlider(node, "Green", "#00ff00", updateMixer);
      node.sliderB = createChannelSlider(node, "Blue", "#0000ff", updateMixer);
      node.custom_widgets.push(node.sliderR, node.sliderG, node.sliderB);

      node.addWidget("button", "Reset", "reset", () => {
        if (confirm("Reset all channel mixer values?")) {
          node.properties.mixer_values = JSON.parse(
            JSON.stringify(DEFAULT_MIXER_VALUES),
          );
          for (const outCh of ["Red", "Green", "Blue"]) {
            for (const inCh of ["Red", "Green", "Blue"]) {
              const c = inCh.charAt(0).toLowerCase();
              updateHiddenWidget(
                node,
                outCh,
                inCh,
                node.properties.mixer_values[outCh][c],
              );
            }
          }
          node.updateSlidersUI();
          node.requestPreviewUpdate();
        }
      });

      node.updateSlidersUI = () => {
        const selected = node.properties.selected_channel;
        const values = node.properties.mixer_values[selected];
        node.sliderR.setValue(values.r, true);
        node.sliderG.setValue(values.g, true);
        node.sliderB.setValue(values.b, true);
        node.setDirtyCanvas(true, true);
      };

      node.updateSlidersUI();
    };

    nodeType.prototype.computeSize = function (out) {
      let size = LiteGraph.LGraphNode.prototype.computeSize.call(this, out);
      const minWidth = 300;
      const minHeight = 580;
      size[0] = Math.max(minWidth, size[0]);
      size[1] = Math.max(minHeight, size[1]);
      return size;
    };

    nodeType.prototype.drawPreviewImage = function (ctx, layout) {
      const previewSize = layout.previewSize;
      const previewCenterX = this.size[0] / 2.0;
      const y = layout.previewY;

      if (this._previewImage && this._previewImage.complete) {
        const img = this._previewImage;
        const aspect = img.width / img.height;

        let drawWidth, drawHeight;

        if (aspect >= 1) {
          drawWidth = previewSize;
          drawHeight = previewSize / aspect;
        } else {
          drawHeight = previewSize;
          drawWidth = previewSize * aspect;
        }

        const drawX = previewCenterX - drawWidth / 2;
        const drawY = y + (previewSize - drawHeight) / 2;

        ctx.save();
        ctx.globalAlpha = 1.0;
        ctx.drawImage(img, drawX, drawY, drawWidth, drawHeight);

        ctx.strokeStyle = "#888";
        ctx.lineWidth = 1;
        ctx.strokeRect(drawX, drawY, drawWidth, drawHeight);
        ctx.restore();
      } else {
        ctx.save();
        ctx.fillStyle = "#AAA";
        ctx.font = "12px Arial";
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";

        ctx.fillText(
          "Run the graph once to generate preview.",
          previewCenterX,
          y + previewSize / 2 - 10,
        );
        ctx.fillText(
          "Note: requires output connection to function.",
          previewCenterX,
          y + previewSize / 2 + 10,
        );
        ctx.restore();
      }
    };

    nodeType.prototype.onDrawForeground = function (ctx) {
      originalOnDrawForeground?.call(this, ctx);
      if (this.flags.collapsed) return;

      ctx.save();
      const layout = getCustomLayout(this);

      [this.sliderR, this.sliderG, this.sliderB].forEach((slider, i) => {
        slider.width = this.size[0] * 0.85;
        slider.x = this.size[0] / 2.0 - slider.width / 2.0;
        slider.y = layout.startY + i * layout.sliderSpacing;
        ctx.save();
        ctx.translate(slider.x, slider.y);
        slider.draw(ctx);
        ctx.restore();
      });

      this.drawPreviewImage(ctx, layout);
      ctx.restore();
    };

    function patchNodeMouseHandlers(node) {
      const originalOnMouseDown = node.onMouseDown;
      const originalOnMouseMove = node.onMouseMove;
      const originalOnMouseUp = node.onMouseUp;
      const originalOnMouseLeave = node.onMouseLeave;

      function dispatch(eventType, event, localPos) {
        if (!node.custom_widgets) return false;

        for (const widget of node.custom_widgets) {
          const handler = widget[eventType];
          if (
            typeof handler === "function" &&
            handler.call(widget, event, localPos)
          ) {
            return true;
          }
        }

        return false;
      }

      node.onMouseDown = function (event, localPos, graphCanvas) {
        const wasHandled = originalOnMouseDown?.call(
          this,
          event,
          localPos,
          graphCanvas,
        );
        if (wasHandled) return true;
        return dispatch("onMouseDown", event, localPos);
      };

      node.onMouseMove = function (event, localPos, graphCanvas) {
        const wasHandled = originalOnMouseMove?.call(
          this,
          event,
          localPos,
          graphCanvas,
        );
        if (wasHandled) return true;
        return dispatch("onMouseMove", event, localPos);
      };

      node.onMouseUp = function (event, localPos, graphCanvas) {
        const wasHandled = originalOnMouseUp?.call(
          this,
          event,
          localPos,
          graphCanvas,
        );
        if (wasHandled) return true;
        return dispatch("onMouseUp", event, localPos);
      };

      node.onMouseLeave = function (event, localPos, graphCanvas) {
        const wasHandled = originalOnMouseLeave?.call(
          this,
          event,
          localPos,
          graphCanvas,
        );
        if (wasHandled) return true;

        const safePos = localPos ?? [
          Number.NEGATIVE_INFINITY,
          Number.NEGATIVE_INFINITY,
        ];

        for (const widget of this.custom_widgets || []) {
          if (typeof widget.onMouseLeave === "function") {
            widget.onMouseLeave(event, safePos);
          } else if (typeof widget.onMouseUp === "function") {
            const upHandled = widget.onMouseUp(event, safePos);
          }
        }

        return false;
      };
    }

    nodeType.prototype.onConfigure = function (info) {
      originalOnConfigure?.call(this, info);
      if (this.properties.mixer_values) {
        queueMicrotask(() => {
          if (this.updateSlidersUI) {
            this.updateSlidersUI();
          }
        });
      }

      if (this.widgets) {
        for (const outCh of ["Red", "Green", "Blue"]) {
          for (const inCh of ["Red", "Green", "Blue"]) {
            const key = `${inCh.toLowerCase()}_in_${outCh.toLowerCase()}`;
            const widget = this.widgets.find((w) => w.name === key);
            if (widget) {
              const c = inCh.charAt(0).toLowerCase();
              this.properties.mixer_values[outCh][c] = widget.value;
            }
          }
        }
      }

      removeInputs(
        this,
        (input) =>
          input.type === "FLOAT" ||
          input.type === "STRING" ||
          input.type === "BOOLEAN",
      );

      this.forceUpdate();
    };

    nodeType.prototype.onAdded = function () {
      patchNodeMouseHandlers(this);

      removeInputs(
        this,
        (input) =>
          input.type === "FLOAT" ||
          input.type === "STRING" ||
          input.type === "BOOLEAN",
      );
    };

    nodeType.prototype.forceUpdate = function () {
      const version_widget = this.getWidget("version");
      if (version_widget) {
        version_widget.value = Date.now();
      }
    };

    nodeType.prototype.onExecuted = function (message) {
      onExecutedOriginal?.apply(this, arguments);

      let key = message?.cache_key;
      if (Array.isArray(key)) key = key.join("");

      if (typeof key === "string") {
        this.previewCacheKey = key;
        this.requestPreviewUpdate();
      } else {
        console.warn(
          `[OlmChannelMixer] Node ${this.id}: Invalid cache key in onExecuted:`,
          key,
        );
      }
    };
  },
});
