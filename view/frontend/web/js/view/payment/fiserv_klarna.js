define(
	[
		'uiComponent',
		'Magento_Checkout/js/model/payment/renderer-list'
	],
	function (Component, rendererList) {
		'use strict';

		let config = (window.checkoutConfig && window.checkoutConfig.payment) ? window.checkoutConfig.payment : {};
		let klarnaCode = 'fiserv_klarna';

		if (config[klarnaCode] && config[klarnaCode].isActive) {
			rendererList.push({
				type: klarnaCode,
				component: 'Fiserv_Payments/js/view/payment/method-renderer/commercehub-klarna'
			});
		}

		return Component.extend({});
	}
);
