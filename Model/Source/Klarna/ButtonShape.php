<?php
namespace Fiserv\Payments\Model\Source\Klarna;

use Magento\Framework\Data\OptionSourceInterface;

class ButtonShape implements OptionSourceInterface
{
	public function toOptionArray()
	{
		return [
			['value' => 'default', 'label' => __('Default')],
			['value' => 'rect', 'label' => __('Rectangle')],
			['value' => 'pill', 'label' => __('Pill')],
		];
	}
}
