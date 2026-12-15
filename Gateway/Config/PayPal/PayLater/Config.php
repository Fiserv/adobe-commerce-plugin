<?php
namespace Fiserv\Payments\Gateway\Config\PayPal\PayLater;

use Fiserv\Payments\Gateway\Config\PayPal\Config as PayPalConfig;

/**
 * PayPal Pay Later config.
 * it is active whenever Pay Later is enabled, even if the PayPal button is disabled.
 */
class Config extends \Magento\Payment\Gateway\Config\Config
{
	const CODE = 'fiserv_paypal_paylater';
	private $paypalConfig;

	public function __construct(
		\Magento\Framework\App\Config\ScopeConfigInterface $scopeConfig,
		PayPalConfig $paypalConfig
	) {
		parent::__construct($scopeConfig, self::CODE, self::DEFAULT_PATH_PATTERN);
		$this->paypalConfig = $paypalConfig;
	}

	/**
	 * Is PayPal Pay Later active
	 *
	 * @param int|null $storeId
	 * @return bool
	 */
	public function isActive($storeId = null): bool
	{
		return $this->paypalConfig->isPayLaterActive($storeId);
	}
}
