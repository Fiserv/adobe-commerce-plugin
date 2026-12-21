<?php
namespace Fiserv\Payments\Model\Source\Klarna;

use Magento\Framework\Data\OptionSourceInterface;

class LogoAlignment implements OptionSourceInterface
{
	public function toOptionArray()
	{
		return [
			['value' => 'default', 'label' => __('Default')],
			['value' => 'left', 'label' => __('Left')],
			['value' => 'center', 'label' => __('Center')],
		];
	}
}
