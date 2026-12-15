<?php
namespace Fiserv\Payments\Gateway\Config\PayPal\PayLater;

use Magento\Payment\Gateway\Config\ValueHandlerInterface;

// Makes the Pay Later method available whenever Pay Later is enabled, independent of the PayPal button.
class ActiveHandler implements ValueHandlerInterface
{
	private $config;

	public function __construct(Config $config)
	{
		$this->config = $config;
	}

	public function handle(array $subject, $storeId = null)
	{
		return $this->config->isActive($storeId);
	}
}
